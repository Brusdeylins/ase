/*
**  Agentic Software Engineering (ASE)
**  Copyright (c) 2025-2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import path                            from "node:path"
import type { IncomingMessage }        from "node:http"
import type { Duplex }                 from "node:stream"

import type Hapi                       from "@hapi/hapi"
import * as v                          from "valibot"
import { WebSocket, WebSocketServer }  from "ws"

import type Log                        from "./ase-lib-log.js"
import { PtyHost, SIZE_MAX, IDLE_MAX } from "./ase-pty-process.js"
import type { PtySpec }                from "./ase-pty-process.js"
import { chatBusyScan, chatTaskOf, chatRemote, chatRemoteStart } from "./ase-chat-core.js"
import type { ChatBusy, ChatRemote }   from "./ase-chat-core.js"
import type { Tool }                   from "./ase-setup-common.js"

/*  the key of a pseudo-terminal session (e.g. "chat:claude:task:foo" of a detachable chat)  */
export const PTY_KEY_RE = /^[A-Za-z0-9#][A-Za-z0-9#:_.-]{0,127}$/

/*  the start of a pseudo-terminal session by a client: an arbitrary program with its arguments,
    absolute working directory, complete environment, initial terminal size, and idle minutes  */
const startSchema = v.object({
    file: v.pipe(v.string(), v.minLength(1)),
    args: v.array(v.string()),
    cwd:  v.pipe(v.string(), v.check((dir) => path.isAbsolute(dir), "expected an absolute path")),
    env:  v.record(v.string(), v.string()),
    cols: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(SIZE_MAX)),
    rows: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(SIZE_MAX)),
    idle: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(IDLE_MAX))
})
export type PtyStart = v.InferOutput<typeof startSchema>

/*  the largest message relayed to resp. from a remote task chat (a pasted text, resp. the replay
    of the output of the chat on attaching)  */
const REMOTE_MAX = 8 * 1024 * 1024

/*  the pseudo-terminal sessions of the ASE service: whether any of them is in use, their end, the
    hand-over of a (by the service already authenticated) WebSocket handshake to the session of
    its path, answering whether the path is the one of a session at all, and, for other routes of
    the service (like the task chat of the web board), whether sessions may start at all (and
    else why not), whether a session runs, the keys of the running ones, whether no further session
    may start, the start of a session (see "PtyHost.start"), the end of a session (answering whether
    it ran), the WebSocket path of attaching to a session, and the observer of the changes of the
    running sessions  */
export type PtyBinding = {
    active:   () => boolean
    stop:     () => Promise<void>
    upgrade:  (req: IncomingMessage, socket: Duplex, head: Buffer, pathname: string,
        reject: (status: number, message: string) => void) => boolean
    enabled:  boolean
    disabled: string
    running:  (key: string) => boolean
    keys:     () => string[]
    full:     () => boolean
    start:    (key: string, spec: PtySpec) => Promise<boolean>
    kill:     (key: string) => boolean
    path:     (key: string) => string
    watch:    (changed: (() => void) | null) => void
}

/*  register the routes of the pseudo-terminal sessions: "GET /pty/{key}" for the state of a
    session, "POST /pty/{key}" for starting it (refused while it runs), "DELETE /pty/{key}" for
    ending it, and the WebSocket "/pty/{key}/attach" for attaching to it, which is handed over
    by the service, as it authenticates all handshakes, where starting and attaching are refused
    unless <enabled> (as without authentication every local user could run programs), where the
    task chats of a remote ASE container (see "chatRemote") start there and attach through a relay  */
export const registerPtyRoutes = (server: Hapi.Server, log: Log, enabled: boolean): PtyBinding => {
    const invalid  = (key: string) => `pty: invalid session key "${key}"`
    const disabled = "pty: pseudo-terminal sessions require the authentication of the ASE service " +
        "(\"project.service.auth\" other than \"none\")"

    /*  the busy state of the running chats of Claude (see "chatBusyScan"), which keeps a working
        chat running without a client beyond its idle time  */
    const busy = new Map<string, ChatBusy>()

    /*  the observer of the changes of the running sessions (see "PtyBinding")  */
    let changed: (() => void) | null = null
    const host = new PtyHost(log, "pty", (key) => busy.get(key)?.busy === true, () => { changed?.() })

    /*  the remote container of the task chat of a session, if it is one and a remote is
        configured (see "chatRemote"), where its failure is passed on as the error text  */
    type Remote = { remote: ChatRemote, tool: Tool, id: string }
    const remoteOf = (key: string): Remote | string | null => {
        const chat = chatTaskOf(key)
        if (chat === null)
            return null
        try {
            const remote = chatRemote(log)
            return remote !== null ? { remote, ...chat } : null
        }
        catch (err: unknown) {
            return err instanceof Error ? err.message : String(err)
        }
    }

    /*  attach a client to a remote task chat: its WebSocket in the container (with the token, which
        so never reaches the client) is opened first, then the handshake of the client is accepted
        and both relay each other's messages unchanged, until either side closes  */
    const bridges = new Set<WebSocket>()
    const wss     = new WebSocketServer({ noServer: true, maxPayload: REMOTE_MAX })
    const bridge = (r: Remote, req: IncomingMessage, socket: Duplex, head: Buffer,
        reject: (status: number, message: string) => void): void => {
        const upstream = new WebSocket(`${r.remote.ws}/${encodeURIComponent(r.id)}?tool=${encodeURIComponent(r.tool)}`, {
            headers: { Authorization: `Bearer ${r.remote.token}` }, perMessageDeflate: false, maxPayload: REMOTE_MAX
        })
        let answered = false
        upstream.once("unexpected-response", (_request, res) => {
            answered = true
            res.resume()
            upstream.terminate()
            reject(502, `pty: remote chat service failed (HTTP status ${res.statusCode ?? 0})`)
        })
        upstream.once("error", () => {
            if (!answered) {
                answered = true
                reject(502, "pty: remote chat service not reachable")
            }
        })
        upstream.once("open", () => {
            answered = true
            wss.handleUpgrade(req, socket, head, (client) => {
                bridges.add(client)
                const end = () => {
                    bridges.delete(client)
                    client.close()
                    upstream.close()
                }
                client.on("message", (data: Buffer, binary: boolean) => { upstream.send(data, { binary }) })
                upstream.on("message", (data: Buffer, binary: boolean) => { client.send(data, { binary }) })
                client.once("close", end)
                upstream.once("close", end)
                client.on("error", end)
                upstream.on("error", end)
            })
        })
    }

    /*  start a session, observing the busy state of a chat of Claude, where the busy states of
        the ended chats are forgotten  */
    const start = async (key: string, spec: PtySpec): Promise<boolean> => {
        for (const k of busy.keys())
            if (!host.running(k))
                busy.delete(k)
        if (!key.startsWith("chat:claude:"))
            return host.start(key, spec)
        const state: ChatBusy = { busy: false, tail: Buffer.alloc(0) }
        const started = await host.start(key, { ...spec, output: (data) => { chatBusyScan(state, data) } })
        if (started)
            busy.set(key, state)
        return started
    }

    /*  the state of a session  */
    server.route({
        method:  "GET",
        path:    "/pty/{key}",
        handler: (request, h) => {
            const key = String(request.params.key)
            if (!PTY_KEY_RE.test(key))
                return h.response({ error: invalid(key) }).code(400)
            const r = remoteOf(key)
            if (typeof r === "string")
                return h.response({ error: r }).code(400)
            if (r !== null)
                return h.response({ running: false, attached: 0 })
            return h.response({ running: host.running(key), attached: host.attached(key) })
        }
    })

    /*  start a session (unless it runs already)  */
    server.route({
        method:  "POST",
        path:    "/pty/{key}",
        options: { payload: { parse: true, allow: "application/json" } },
        handler: async (request, h) => {
            const key = String(request.params.key)
            if (!PTY_KEY_RE.test(key))
                return h.response({ error: invalid(key) }).code(400)
            if (!enabled)
                return h.response({ error: disabled }).code(403)
            const spec = v.safeParse(startSchema, request.payload)
            if (!spec.success)
                return h.response({ error: `pty: invalid start: ${v.summarize(spec.issues)}` }).code(400)

            /*  a remote task chat starts in its container (idempotently), ignoring the program  */
            const r = remoteOf(key)
            if (typeof r === "string")
                return h.response({ error: r }).code(400)
            if (r !== null) {
                try {
                    await chatRemoteStart(r.remote, r.id, r.tool, spec.output.cols, spec.output.rows)
                }
                catch (err: unknown) {
                    return h.response({ error: err instanceof Error ? err.message : String(err) }).code(502)
                }
                return h.response({ running: true })
            }
            if (host.running(key))
                return h.response({ error: `pty: session "${key}" runs already` }).code(409)
            if (host.full())
                return h.response({ error: "pty: too many running sessions" }).code(429)
            let started: boolean
            try {
                started = await start(key, spec.output)
            }
            catch (err: unknown) {
                const message = err instanceof Error ? err.message : String(err)
                log.write("warning", message)
                return h.response({ error: message }).code(500)
            }

            /*  refuse a start which a concurrent one preceded meanwhile  */
            if (!started)
                return h.response({ error: `pty: session "${key}" runs already` }).code(409)
            return h.response({ running: true })
        }
    })

    /*  end a session (if it runs), answering whether it ran  */
    server.route({
        method:  "DELETE",
        path:    "/pty/{key}",
        handler: (request, h) => {
            const key = String(request.params.key)
            if (!PTY_KEY_RE.test(key))
                return h.response({ error: invalid(key) }).code(400)
            return h.response({ running: host.kill(key) })
        }
    })

    /*  the binding of the sessions into the service  */
    return {
        enabled,
        disabled,
        running:  (key) => host.running(key),
        keys:     () => host.keys(),
        full:     () => host.full(),
        start,
        kill:     (key) => host.kill(key),
        path:     (key) => `/pty/${encodeURIComponent(key)}/attach`,
        watch:    (observer) => { changed = observer },
        active:   () => host.active() || bridges.size > 0,
        stop:     () => {
            for (const client of bridges)
                client.terminate()
            return host.stop()
        },
        upgrade:  (req, socket, head, pathname, reject) => {
            const m = /^\/pty\/([^/]+)\/attach$/.exec(pathname)
            if (m === null)
                return false
            let key = m[1]
            try {
                key = decodeURIComponent(key)
            }
            catch {
                /*  keep a malformed escape undecoded, failing the key check  */
            }
            if (!PTY_KEY_RE.test(key))
                reject(400, invalid(key))
            else if (!enabled)
                reject(403, disabled)
            else {
                const r = remoteOf(key)
                if (typeof r === "string")
                    reject(400, r)
                else if (r !== null)
                    bridge(r, req, socket, head, reject)
                else
                    host.upgrade(req, socket, head, key, reject)
            }
            return true
        }
    }
}

