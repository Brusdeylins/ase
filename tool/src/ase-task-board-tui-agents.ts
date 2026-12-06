/*
**  Agentic Software Engineering (ASE)
**  Copyright (c) 2025-2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import React                                  from "react"
import { Box, Text }                          from "ink"

import { clampLines, agentLabel, agentUser, agentUptime, agentUsage, agentDuration } from "./ase-task-board-core.js"
import type { AgentsState, SurfaceView }      from "./ase-task-board-core.js"
import type { BoardClient }                   from "./ase-task-board-client.js"
import type { AgentPresence }                 from "./ase-agent-relay-core.js"
import type { FleetView, FleetAgent, FleetSource } from "./ase-agent-fleet-core.js"
import { h, clean, keysHint }                 from "./ase-task-board-tui-view.js"
import { agentLogLines, agentLogKey }         from "./ase-task-board-tui-popup.js"
import type { BoardCtx }                      from "./ase-task-board-tui-state.js"
import type { Confirm }                       from "./ase-task-board-tui-model.js"
import type { useBusy }                       from "./ase-task-board-tui-hooks.js"
import { palette, cx, pulseFrames }           from "./ase-task-board-tui-style.js"

/*  the agents view of the terminal board: its layout helpers, its state hook, and its rendering  */

/*  the width of the master list (incl. its frame) and the height of an agent card of the agents view,
    the height of its panes with the process and accounting of the selected agent (incl. their frames),
    and the least number of lines of its detail view, which its pane of the fleet section leaves  */
const AGENT_W = 36
const AGENT_H = 6
export const AGENT_INFO_H = 6
const LOG_MIN = 5

/*  the inner width of the detail view of the agents view on a screen width (without the side paddings
    of the screen, the frame and its left padding, the master list, the gap between the master list
    and the detail view, and the always reserved scroll bar)  */
export const agentLogWidth = (columns: number): number =>
    Math.max(10, columns - 2 - AGENT_W - 1 - 3 - 2)

/*  the cards of the master list of the agents view: one per agent of the fleet configuration (with its
    running agent, if any) and one per running agent not of the fleet (so agents of the same name on
    other hosts or run standalone keep their cards), with the state of the card: running, restarting
    (a member of the running fleet awaiting its restart), configured (to start at the next fleet
    start), stopping (a member of the running fleet to stop at its next restart), or inactive, the
    running and the configured ones first, then the stopping ones, and the inactive ones last (each
    in the order of the configuration); the cards of a not yet existing configuration are none  */
export type AgentState = "running" | "restarting" | "configured" | "stopping" | "inactive"
export type AgentCard  = {
    id: string, name: string, kind: string, state: AgentState, agent: AgentPresence | null, entry: FleetAgent | null
}
export const agentCards = (agents: AgentPresence[], fleet: FleetView | null): AgentCard[] => {
    const entries = fleet?.exists === true ? fleet.agents : []
    const members = fleet?.members ?? {}
    const names   = new Set(entries.map((e) => e.name))

    /*  whether a running agent is a member of the running fleet of this host (by its pid)  */
    const local   = (a: AgentPresence) => a.host === fleet?.host && members[a.name] === a.pid
    const cards   = [
        ...entries.map((entry): AgentCard => {
            const pid   = members[entry.name]
            const agent = agents.find((a) => local(a) && a.name === entry.name) ?? null
            const state = entry.section === "active" ?
                (pid === undefined ? "configured" : pid === null ? "restarting" : "running") :
                (pid === undefined ? "inactive" : "stopping")
            return { id: agent?.id ?? `fleet:${entry.name}`, name: entry.name, kind: entry.kind, state, agent, entry }
        }),
        ...agents.filter((a) => !names.has(a.name) || !local(a)).map((agent): AgentCard => {
            const state = local(agent) ? "stopping" : "running"
            return { id: agent.id, name: agent.name, kind: agent.kind, state, agent, entry: null }
        })
    ]
    const rank = (card: AgentCard) => card.state === "inactive" ? 2 : card.state === "stopping" ? 1 : 0
    return cards.sort((a, b) => rank(a) - rank(b))
}

/*  the mode of an agent card (as announced by its running agent, else as resolved from its
    configuration, "in code" for a definition in code, which the board does not resolve)  */
const cardMode = (card: AgentCard): string => {
    const mode = card.agent?.mode ?? card.entry?.mode ?? ""
    return mode !== "" ? clean(mode) : card.entry?.code === true ? "in code" : "none"
}

/*  the notes on the states of the cards (shown behind the state of the selected agent in its pane
    of the fleet section)  */
const agentStates: Record<AgentState, string> = {
    running:    "",
    restarting: "restarts after its exit",
    configured: "starts at the next fleet start",
    stopping:   "stops at the next fleet restart",
    inactive:   "not started by the fleet"
}

/*  the lines of the pane with the section of the selected agent card in the fleet configuration on
    a width (once the configuration exists), each as segments of its texts (the names of the fields,
    their values, the argument hints of skills, and errors in signal color): the kind, mode, section
    (with the note on its state), parallelism, and model, and the parameters, side by side on at
    most three lines, below them the prompt and the follow-up prompt with their skills and
    arguments (each followed by the argument hint of its skill, resp. that it is not found) on a
    single line, and the error of the agent on a single line, where a definition in code (not
    resolved by the board) is noted instead of the model, parameters, and prompts  */
type SectionSeg = { text: string, tone: "name" | "value" | "hint" | "bad" }
export const sectionLines = (card: AgentCard | undefined, fleet: FleetView | null, width: number): SectionSeg[][] => {
    if (card === undefined || fleet?.exists !== true)
        return []
    const entry  = card.entry
    const note   = agentStates[card.state] !== "" ? ` (${agentStates[card.state]})` : ""
    const fields = [
        { name: "kind:", text: card.kind },
        { name: "mode:", text: cardMode(card) },
        { name: "section:", text: entry === null || entry.section === "none" ? "not configured" : entry.section + note },
        ...(entry === null ? [] : [ { name: "parallel:", text: entry.parallel !== "" ? entry.parallel : "default" } ]),
        ...(entry === null || entry.code ? [] : [
            { name: "model:", text: entry.model !== "" ? entry.model : "default" },
            ...entry.params.map((p) => ({ name: `${p.name}:`, text: p.value })) ])
    ]
    const rows = [ [] ] as SectionSeg[][]
    let   used = 0
    for (const f of fields) {
        const w = f.name.length + 1 + clean(f.text).length
        if (used > 0 && used + 3 + w > width) {
            rows.push([])
            used = 0
        }
        rows[rows.length - 1].push({ text: used > 0 ? "   " : "", tone: "name" }, { text: `${f.name} `, tone: "name" }, { text: clean(f.text), tone: "value" })
        used += (used > 0 ? 3 : 0) + w
    }
    rows.length = Math.min(rows.length, 3)
    if (entry?.code === true)
        rows.push([ { text: "definition: ", tone: "name" }, { text: "in code, checked at the fleet start", tone: "value" } ])
    else if (entry !== null && entry.prompts.length > 0)
        rows.push(entry.prompts.flatMap((p, i): SectionSeg[] => [
            { text: `${i > 0 ? "   " : ""}${p.name}: `, tone: "name" },
            { text: clean(`${p.skill !== "" ? `${p.skill} ` : ""}${p.args}`), tone: "value" },
            ...(p.hint === null ? [ { text: "  skill not found", tone: "bad" as const } ] :
                p.hint !== "" ? [ { text: `  ${clean(p.hint)}`, tone: "hint" as const } ] : []) ]))
    for (const line of clampLines(clean(entry?.error ?? ""), Math.max(1, width - 7), 1))
        rows.push([ { text: "error: ", tone: "name" }, { text: line, tone: "bad" } ])
    return rows
}

/*  the pane with the operation of the selected agent card of the agents view on a screen width: its
    name and title on its first line and its description (of its running agent, else as resolved
    from the configuration), word-wrapped onto the inner width of the
    pane (the one of the detail view plus the scroll bar, minus the right padding) and clamped to at
    most six lines, and the height of this pane (incl. its frame)  */
export type AgentOp = { name: string, title: string, desc: string[] }
export const agentOpLines = (card: AgentCard | undefined, columns: number): AgentOp => {
    const op = card?.agent ?? card?.entry
    return {
        name:  clean(card?.name ?? ""),
        title: clean(op?.title ?? ""),
        desc:  clampLines(clean(op?.description ?? ""), agentLogWidth(columns) + 1, 6)
    }
}
export const agentOpHeight = (op: AgentOp): number =>
    2 + 1 + op.desc.length

/*  the state of the definition of the selected agent card (by its <name>), which the detail view
    shows instead of the agent log: whether it is shown, its sources (as fetched from the service
    for the agent, or the error of fetching them) with the selected one and its text lines, scrolled
    within a <height>, where the sources are fetched while the definition is shown, and again whenever
    the fleet changes (as its files may have changed)  */
const useAgentDefinition = (client: BoardClient, view: SurfaceView, fleet: FleetView | null, name: string | undefined, height: number) => {
    const [ shown,   setShown   ] = React.useState(false)
    const [ fetched, setFetched ] = React.useState<{ name: string, sources: FleetSource[], error: string | null } | null>(null)
    const [ index,   setIndex   ] = React.useState(0)
    const [ scroll,  setScroll  ] = React.useState(0)
    const seq = React.useRef(0)
    React.useEffect(() => {
        if (!shown || view !== "agents" || name === undefined)
            return
        const n = ++seq.current
        client.fleetDefinition(name).then((sources) => {
            if (n === seq.current)
                setFetched({ name, sources, error: null })
        }).catch((err: unknown) => {
            if (n === seq.current)
                setFetched({ name, sources: [], error: err instanceof Error ? err.message : String(err) })
        })
    }, [ client, shown, view, name, fleet ])
    const sources = fetched !== null && fetched.name === name ? fetched : null
    const list    = sources?.sources ?? []
    const at      = Math.min(index, list.length - 1)
    const lines   = React.useMemo(() => (list.at(at)?.text ?? "").split(/\r?\n/).map((line) => clean(line.replace(/\t/g, "    "))), [ sources, at ])
    const max     = Math.max(0, lines.length - height)
    const first   = Math.min(scroll, max)

    /*  toggle the definition, step to the next source (around), scroll, and select the first source again  */
    const toggle = (): void => {
        setShown(!shown)
    }
    const step = (): void => {
        if (list.length > 0) {
            setIndex((at + 1) % list.length)
            setScroll(0)
        }
    }
    const scrollBy = (delta: number | "top" | "bottom"): void => {
        setScroll(delta === "top" ? 0 : delta === "bottom" ? max : Math.max(0, Math.min(max, first + delta)))
    }
    const reset = (): void => {
        setIndex(0)
        setScroll(0)
    }
    return { shown, sources, at, lines, first, max, height, toggle, step, scrollBy, reset }
}

/*  the state of the agents view: the agent cards of the master list, the selected one (followed by its id,
    else, until explicitly selected again, the one at the index of the previously selected one) with
    its running agent (if any), the lines of its operation pane, and the lines of the recent processing log of its agent in the detail view (within its frame), scrolled
    to the bottom unless explicitly scrolled up, where the scroll position is anchored to the
    processing log line at its top (as the oldest lines are dropped once the recent lines are
    complete), falling back to the top once this line was dropped, too  */
export const useAgentsView = (ctx: {
    client:  BoardClient
    view:    SurfaceView
    agents:  AgentsState | null
    fleet:   FleetView | null
    columns: number
    boardH:  number
}) => {
    const { client, view, agents, fleet, columns, boardH } = ctx
    const [ agentSel,  setAgentSel  ] = React.useState("")
    const [ logScroll, setLogScroll ] = React.useState<{ key: string, offset: number } | null>(null)
    const cards     = React.useMemo(() => agentCards(agents?.agents ?? [], fleet), [ agents, fleet ])
    const agentHit  = cards.findIndex((c) => c.id === agentSel)
    const agentLast = React.useRef(0)
    const agentIdx  = agentHit >= 0 ? agentHit : Math.max(0, Math.min(agentLast.current, cards.length - 1))
    const card      = cards.at(agentIdx)
    const agent     = card?.agent ?? undefined
    const agentOp   = React.useMemo(() => agentOpLines(card, columns), [ card, columns ])
    const logLines  = React.useMemo(() => agent !== undefined ? agentLogLines(agent, agentLogWidth(columns)) : [], [ agent, columns ])

    /*  the pane of the fleet section gets the lines the detail view can spare (its frame and at least
        LOG_MIN lines of its own remain), cut from the bottom, else none, so all panes fit the board  */
    const room      = boardH - agentOpHeight(agentOp) - AGENT_INFO_H - 2
    const wanted    = React.useMemo(() => sectionLines(card, fleet, agentLogWidth(columns) + 1), [ card, fleet, columns ])
    const section   = wanted.slice(0, Math.max(0, room - LOG_MIN - 2))
    const logH      = Math.max(1, room - (section.length > 0 ? section.length + 2 : 0))
    const logMax    = Math.max(0, logLines.length - logH)
    const def       = useAgentDefinition(client, view, fleet, card?.name, Math.max(1, logH - 2))
    let   logFirst  = logMax
    if (logScroll !== null && agentHit >= 0 && agent !== undefined) {
        const entry = agent.recent.findIndex((line) => agentLogKey(line) === logScroll.key)
        logFirst = entry < 0 ? 0 :
            Math.max(0, Math.min(logMax, logLines.findIndex((line) => line.entry === entry) + logScroll.offset))
    }

    /*  remember the index of the selected agent, and once it vanished (or initially), explicitly
        select the agent at its previous index (resp. the first one), following its log at the bottom  */
    React.useEffect(() => {
        if (agentHit >= 0)
            agentLast.current = agentHit
        else if (cards.length > 0) {
            setAgentSel(cards[agentIdx].id)
            setLogScroll(null)
        }
    }, [ agentHit, agentIdx, cards ])

    /*  select another agent (relative to the selected one), following its log at the bottom
        and showing the first source of its definition  */
    const selectAgent = (delta: number): void => {
        if (cards.length === 0)
            return
        setAgentSel(cards[Math.max(0, Math.min(cards.length - 1, agentIdx + delta))].id)
        setLogScroll(null)
        def.reset()
    }

    /*  scroll the detail view (by lines, or to its top or bottom): its definition, resp. its log,
        anchored to the processing log line of its top row, and following it
        again at the bottom once scrolled down to it  */
    const scrollLog = (delta: number | "top" | "bottom"): void => {
        if (def.shown) {
            def.scrollBy(delta)
            return
        }
        const next = delta === "top" ? 0 : delta === "bottom" ? logMax : Math.max(0, Math.min(logMax, logFirst + delta))
        const line = logLines[next]
        if (next >= logMax || line === undefined || agent === undefined) {
            setLogScroll(null)
            return
        }
        const start = logLines.findIndex((l) => l.entry === line.entry)
        setLogScroll({ key: agentLogKey(agent.recent[line.entry]), offset: next - start })
    }

    /*  select an agent by its id (e.g. from the agent graph), following its log at the bottom  */
    const focusAgent = (id: string): void => {
        setAgentSel(id)
        setLogScroll(null)
        def.reset()
    }
    return { cards, agentIdx, card, agent, agentOp, section, logLines, logH, logFirst, logMax, def, selectAgent, scrollLog, focusAgent }
}

/*  the confirmation of a start of the fleet, resp. of a restart of the running fleet (naming its
    busy agents), or the reason refusing it (an invalid configuration, or a restart in progress)  */
export const fleetAsk = (fleet: FleetView, cards: AgentCard[]): Confirm | string => {
    const action = fleet.running ? "restart" : "start"
    if (fleet.error !== null || fleet.restarting)
        return `${action}ing the fleet failed: ${fleet.error ?? "fleet: a restart of the fleet is in progress"}`
    const busy = cards.filter((c) => c.agent?.state === "busy").map((c) => c.name)
    return {
        kind: action, id: "", yes: false,
        note: busy.length > 0 ? `${busy.length} ${busy.length === 1 ? "agent" : "agents"} busy: ${busy.join(", ")}` : undefined
    }
}

/*  the actions of the fleet in the agents view: activate resp. deactivate the agent <name> in the
    fleet configuration, noting that it applies at the next fleet start, and start resp. restart the
    fleet (the service then pushing the changed fleet)  */
export const fleetActions = (ctx: {
    client:    BoardClient
    setNotice: (notice: string | null) => void
    track:     ReturnType<typeof useBusy>["track"]
}) => {
    const { client, setNotice, track } = ctx
    const setAgentActive = (name: string, active: boolean): void => {
        track({ text: `saving fleet section of agent "${name}"` }, client.fleetAgent(name, active)).then(() => {
            setNotice(`agent "${name}" ${active ? "activated (starts at the next fleet start)" :
                "deactivated (not started at the next fleet start)"}`)
        }).catch((err: unknown) => {
            setNotice(`${active ? "activating" : "deactivating"} agent "${name}" failed: ${err instanceof Error ? err.message : String(err)}`)
        })
    }
    const startFleet = (action: "start" | "restart"): void => {
        track({ text: `${action}ing fleet` }, client.fleetStart(action)).then(() => {
            setNotice(action === "start" ? "fleet started" : "fleet restarting")
        }).catch((err: unknown) => {
            setNotice(`${action}ing the fleet failed: ${err instanceof Error ? err.message : String(err)}`)
        })
    }
    return { setAgentActive, startFleet }
}

/*  render the status of the fleet above the cards of the master list of the agents view (on a
    width) and tell its height: its line with whether the fleet runs (or restarts) and how many of
    its configured agents are active (without the count for an invalid configuration, and without
    "active" if it does not fit), below it the error of its configuration or the failure of its last
    start (in signal color, on at most two lines), else whether the configuration changed since
    the fleet loaded it, and the key starting resp. restarting the fleet (unless it restarts), and
    a blank line, cut from the bottom to the <spare> lines the cards leave (none if they leave none)  */
const renderFleet = (fleet: FleetView, dim: boolean, width: number, spare: number) => {
    const bold   = (text: string) => h(Text, cx("bold"), text)
    const active = fleet.agents.filter((a) => a.section === "active").length
    const total  = fleet.agents.filter((a) => a.section !== "none").length
    const state  = fleet.restarting ? "restarting" : fleet.running ? "running" : "not running"
    const long   = `fleet: ${state} · ${active}/${total} active`.length > width
    const note   = fleet.error ?? fleet.failure
    const rows   = note !== null ? clampLines(clean(note), width, 2) : [
        [ ...(fleet.changed ? [ "fleet.yaml changed" ] : []), ...(fleet.restarting ? [] : [ `F: ${fleet.running ? "restart" : "start"}` ]) ].join(" · ") || " "
    ]
    const lines  = [
        h(Text, { key: "fleet", ...cx("normal", "truncate", dim && "dimmed") }, "fleet: ", bold(state),
            ...(fleet.error !== null ? [] : [ " · ", bold(String(active)), "/", bold(String(total)), long ? "" : " active" ])),
        ...rows.map((line, i) => h(Text, { key: i, ...cx(note !== null ? "signal" : "normal", "truncate", dim && "dimmed") }, line)),
        h(Text, { key: "gap" }, " ")
    ].slice(0, Math.max(0, spare))
    return {
        height: lines.length,
        node:   h(Box, { key: "fleet", flexShrink: 0, flexDirection: "column" }, ...lines)
    }
}

/*  render the agents view: on the left the framed master list "agents" with the status of the fleet and
    the agents as vertically aligned cards (name and state, kind and mode of operation, and the ids of the tasks it is
    busy with, inversely with the task icon, else "none (waiting)"), scrolled to keep the selected agent visible, and on
    the right (taking the remaining width) the framed pane of the operation of the selected agent (its
    name inversely with the agent icon, its title in bold, and its description), below it two equally wide framed panes of the selected agent
    (in accent color, like the efficiency of the statistics view): its process (host, process id,
    user name and id, and working directory, cut at its start) and its accounting (uptime, age of its
    heartbeat, and total and last usage of the agent tool), and below them the framed detail view "agent log" with the recent processing log of
    the selected agent, scrolled to the bottom unless scrolled up, and with the scroll position
    overlaid onto its frame  */
export const renderAgents = (ctx: BoardCtx) => {
    const { agents, fleet, entry, cards: list, agentIdx, card: selected, agent, agentOp, section, logLines, logH, logFirst, logMax, def, boardH, dim, mouse, pulse, now, beatOf, agentRef } = ctx

    /*  the status of the fleet (once its configuration exists)  */
    const status = fleet?.exists === true ? renderFleet(fleet, dim, AGENT_W - 4, boardH - 2 - AGENT_H - 1) : null

    /*  the visible agent cards, where a line is reserved for the indicator of the hidden ones (like in the lanes)  */
    const room  = boardH - 2 - (status?.height ?? 0)
    const all   = Math.max(1, Math.floor(room / AGENT_H))
    const fit   = list.length > all ? Math.max(1, Math.floor((room - 1) / AGENT_H)) : all
    const first = Math.max(0, Math.min(agentIdx - fit + 1, list.length - fit))
    const above = first
    const below = Math.max(0, list.length - first - fit)
    const empty = agents !== null && !agents.connected ? "agent relay unreachable — reconnecting …" : "no agents running"
    const none  = selected !== undefined ? "not running" : empty
    const frameTitle = (accent: boolean, ...parts: React.ReactNode[]) => h(Box, { key: "title", position: "absolute", top: 0, left: 0, width: "100%", justifyContent: "center" },
        h(Text, { ...cx(accent ? "accent" : "dim", dim && "dimmed"), wrap: "truncate" }, "[ ", ...parts, " ]"))
    const title      = (text: string, accent = false) => frameTitle(accent, h(Text, cx("bold"), text))

    /*  the master list, where the top border of a card carries on its right side (like the
        task cards of the active lanes) the pulse of a busy agent, resp. the circle of a waiting
        or not running one, and the top right corner inside the card carries its state (unless
        running, once the fleet configuration exists, and dimmed for an inactive agent) and the
        heart of its running agent (filled for a second after each received heartbeat, else empty)  */
    const cardW = AGENT_W - 4
    const card  = (c: AgentCard, n: number) => {
        const a     = c.agent
        const on    = n === agentIdx && !dim
        const tint  = on ? palette.signal : a?.state === "busy" ? palette.accent : c.state === "inactive" ? palette.dim : palette.normal
        const label = (text: string) => text.padEnd(6)
        const val   = (text: string) => h(Text, { bold: true }, text)
        const state = fleet?.exists === true && c.state !== "running" ? c.state : ""
        const [ cl, cm, cr ] = on ? [ "┏", "━", "┓" ] : [ "┌", "─", "┐" ]
        const mark  = a?.state !== "busy" ? "○" : pulse >= 0 ? pulseFrames[pulse] : pulseFrames[0]
        return h(Box, { key: c.id, ref: agentRef(c.id), width: cardW, height: AGENT_H, flexShrink: 0, flexDirection: "column" },
            h(Text, { color: tint, dimColor: dim, wrap: "truncate" }, cl + cm.repeat(Math.max(0, cardW - 4)) + mark + cm + cr),
            h(Box, {
                height: AGENT_H - 1, flexDirection: "column", paddingX: 1,
                borderStyle: on ? "bold" : "single", borderTop: false, borderColor: tint, borderDimColor: dim
            },
            h(Box, { flexDirection: "row" },
                h(Box, { flexGrow: 1, flexShrink: 1 },
                    h(Text, { wrap: "truncate" }, h(Text, { ...cx("badge"), color: tint, dimColor: dim }, ` ⚉ ${clean(c.name)} `))),
                h(Box, { flexShrink: 0, marginLeft: 1 },
                    h(Text, { color: tint, dimColor: dim }, [ state, ...(a !== null ? [ beatOf(a.id) ? "♥" : "♡" ] : []) ].join(" ").trim()))),
            h(Text, { color: tint, dimColor: dim, wrap: "truncate" }, label("kind:"), val(clean(c.kind))),
            h(Text, { color: tint, dimColor: dim, wrap: "truncate" }, label("mode:"), val(cardMode(c))),
            h(Text, { color: tint, dimColor: dim, wrap: "truncate" }, label("task:"), ...(a === null || a.tasks.length === 0 ?
                [ val(`none (${a !== null ? "waiting" : c.state})`) ] :
                a.tasks.flatMap((id, k) => [ k > 0 ? " " : "", h(Text, { key: id, ...cx("badge"), color: tint, dimColor: dim }, ` ≡ ${clean(id)} `) ])))))
    }

    /*  the space left besides the fully visible cards is filled by a partially visible
        card (like in the lanes), cut at its top above them if scrolled, else cut at its bottom below them  */
    const part  = above > 0 || below > 0 ? room - 1 - fit * AGENT_H : 0
    const clip  = (n: number, cut: "top" | "bottom") => h(Box, {
        key: `part-${cut}`, height: part, flexShrink: 0, overflow: "hidden", flexDirection: "column",
        justifyContent: cut === "top" ? "flex-end" : "flex-start"
    }, card(list[n], n))
    const cards = [
        ...(part > 0 && above > 0 ? [ clip(first - 1, "top") ] : []),
        ...list.slice(first, first + fit).map((c, i) => card(c, first + i)),
        ...(part > 0 && above === 0 && below > 0 ? [ clip(first + fit, "bottom") ] : [])
    ]
    const master = h(Box, { key: "master", width: AGENT_W, height: boardH, flexShrink: 0 },
        h(Box, { paddingX: 1, ...cx("grow", "column", "frame", "border-dim", dim && "border-dimmed") },
            ...(status !== null ? [ status.node ] : []),
            ...(cards.length > 0 ? cards : [ h(Text, { key: "empty", ...cx("dim", dim && "dimmed") }, empty) ]),

            /*  the centered indicator of the hidden agent cards, pushed to the bottom by a growing spacer  */
            ...(above > 0 || below > 0 ? [ h(Box, { key: "spacer", flexGrow: 1 }),
                h(Box, { key: "more", justifyContent: "center" },
                    h(Text, cx("dim", dim && "dimmed"),
                        [ ...(above > 0 ? [ `△ ${above}` ] : []), ...(below > 0 ? [ `▽ ${below}` ] : []) ].join(" "))) ] : [])),
        title("Agents"))

    /*  the detail view, with a vertical scroll bar directly at its right border (like the read dialog)  */
    const lines  = logLines.slice(logFirst, logFirst + logH)
    const bar    = (total: number, height: number, first: number, max: number) => {
        const size = Math.max(1, Math.round(height * Math.min(1, height / Math.max(1, total))))
        const at   = max === 0 ? 0 : Math.round((height - size) * first / max)
        return (i: number) => total <= height ? "  " : i >= at && i < at + size ? " █" : " ░"
    }
    const field  = (name: string, value: string, width: number, wrap: "truncate" | "truncate-start" = "truncate") =>
        h(Box, { key: name },
            h(Box, { flexShrink: 0 },
                h(Text, cx("accent", dim && "dimmed"), name.padEnd(width))),
            h(Box, { flexGrow: 1, flexShrink: 1 },
                h(Text, { ...cx("accent", "bold", dim && "dimmed"), wrap }, value)))
    const pane   = (key: string, text: string, rows: ReturnType<typeof field>[] | null, first = false, accent = false) =>
        h(Box, { key, flexGrow: 1, flexBasis: 0, marginLeft: first ? 0 : 1 },
            h(Box, { paddingX: 1, ...cx("grow", "column", "frame", accent ? "border-accent" : "border-dim", dim && "border-dimmed") },
                ...(rows ?? [ h(Text, { key: "none", ...cx("dim", "truncate", dim && "dimmed") }, none) ])),
            title(text, accent))

    /*  the fields of a pane of the running agent (none for a card without a running agent)  */
    const of     = (fields: (a: AgentPresence) => ReturnType<typeof field>[]) => agent !== undefined ? fields(agent) : null
    const op     = h(Box, { key: "op", height: agentOpHeight(agentOp), flexShrink: 0 },
        pane("operation", "Operation", selected === undefined ? null : [
            h(Text, { key: "title", ...cx("normal", "truncate", dim && "dimmed") },
                h(Text, cx("normal", "badge", dim && "dimmed"), ` ⚉ ${agentOp.name} `), " ",
                agentOp.title !== "" ? h(Text, cx("bold"), agentOp.title) :
                    agentOp.desc.length === 0 ? h(Text, cx("dim"), "(no operation title and description)") : ""),
            ...agentOp.desc.map((line, i) => h(Text, { key: `desc-${i}`, ...cx("normal", "truncate", dim && "dimmed") }, line)) ], true))
    const config = h(Box, { key: "config", height: section.length + 2, flexShrink: 0 },
        pane("section", "Fleet Section", section.map((segs, i) => h(Text, { key: `section-${i}`, ...cx("normal", "truncate", dim && "dimmed") },
            ...segs.map((seg, k) => h(Text, { key: k, ...cx(seg.tone === "value" ? "bold" : seg.tone === "name" ? "normal" : seg.tone === "hint" ? "dim" : "signal") }, seg.text)))), true))
    const info   = h(Box, { key: "info", height: AGENT_INFO_H, flexShrink: 0 },
        pane("process", "Process", of((a) => [
            field("host:",              clean(a.host), 6),
            field("pid:",               String(a.pid), 6),
            field("uid:",               clean(agentUser(a)), 6),
            field("cwd:",               clean(a.cwd ?? "n/a"), 6, "truncate-start") ]), true, true),
        pane("accounting", "Accounting", of((a) => [
            field("uptime:",            agentUptime(a), 18),
            field("heartbeat:",         `${agentDuration(now - a.beat)} ago`, 18),
            field("usage (total):",     agentUsage(a.usage?.total), 18),
            field("usage (last job):",  agentUsage(a.usage?.last), 18) ]), false, true))
    const logBar = bar(logLines.length, logH, logFirst, logMax)
    const defBar = bar(def.lines.length, def.height, def.first, def.max)
    const defSrc = def.sources?.sources ?? []
    const defCur = defSrc.at(def.at)
    const defMsg = selected === undefined ? empty : def.sources === null ? "loading definition …" : def.sources.error ?? "(no definition available)"
    const rows   = !def.shown ? (agent === undefined ? [ h(Text, { key: "none", ...cx("dim", dim && "dimmed") }, none) ] :
        lines.length === 0 ? [ h(Text, { key: "none", ...cx("dim", dim && "dimmed") }, "(no processing log lines yet)") ] :
            lines.map((line, i) => h(Box, { key: logFirst + i },
                h(Box, { flexGrow: 1, flexShrink: 1 },
                    h(Text, cx("truncate", dim && "dimmed"),
                        h(Text, cx("normal", dim && "dimmed"), line.prefix),
                        ...(line.task !== "" ? [ h(Text, cx(line.tone, "badge", dim && "dimmed"), ` ≡ ${line.task} `), " " ] : []),
                        h(Text, cx(line.tone, dim && "dimmed"), line.level),
                        h(Text, cx(line.tone, dim && "dimmed"), line.text))),
                h(Text, cx("signal", dim && "dimmed"), logBar(i))))) :
        defCur === undefined ? [ h(Text, { key: "none", ...cx("dim", dim && "dimmed") }, defMsg) ] : [
            h(Box, { key: "tabs" },
                ...defSrc.flatMap((src, k) => [ ...(k > 0 ? [ h(Text, { key: `gap-${k}` }, " ") ] : []),
                    h(Text, { key: src.label, color: k === def.at ? palette.signal : palette.accent, bold: k === def.at, inverse: true, dimColor: dim },
                        ` ${clean(src.label)} `) ]),
                h(Box, { flexGrow: 1 }),
                h(Text, cx("dim", dim && "dimmed"), "read-only ")),
            h(Text, { key: "gap" }, " "),
            ...def.lines.slice(def.first, def.first + def.height).map((line, i) => h(Box, { key: `def-${def.first + i}` },
                h(Box, { flexGrow: 1, flexShrink: 1 },
                    h(Text, cx("normal", "truncate", dim && "dimmed"), line === "" ? " " : line)),
                h(Text, cx("signal", dim && "dimmed"), defBar(i)))) ]
    const pos    = def.shown ? (defCur === undefined ? null : def.lines.length <= def.height ? `[ ${def.lines.length} lines ]` :
        `[ lines ${def.first + 1}–${Math.min(def.lines.length, def.first + def.height)} of ${def.lines.length} ]`) :
        agent === undefined ? null : logLines.length <= logH ? `[ ${logLines.length} lines ]` :
            `[ lines ${logFirst + 1}–${logFirst + lines.length} of ${logLines.length} · ${logFirst >= logMax ? "following" : "scrolled"} ]`
    const log    = h(Box, { key: "log", flexGrow: 1 },
        h(Box, { paddingLeft: 1, ...cx("grow", "column", "frame", "border-dim", dim && "border-dimmed") }, ...rows),
        frameTitle(false, h(Text, cx(!def.shown && "bold"), "Recent Log Entries"), " │ ", h(Text, cx(def.shown && "bold"), "Definition")),
        ...(pos !== null ? [ h(Box, { key: "pos", position: "absolute", bottom: 0, right: 2 }, h(Text, cx("dim", dim && "dimmed"), pos)) ] : []))
    const detail = h(Box, { key: "detail", flexGrow: 1, height: boardH, marginLeft: 1, flexDirection: "column" }, op, ...(section.length > 0 ? [ config ] : []), info, log)
    return [
        h(Box, { key: "agents", height: boardH, paddingX: 1 }, master, detail),
        h(Box, { key: "info", ...cx("bar") },
            h(Text, cx("hint", "truncate", dim && "dimmed"), keysHint(ctx.surface, selected === undefined ? " " : [
                "agent: ",    h(Text, { key: "agent",  ...cx("bold") }, clean(agentLabel(selected))),
                ...(agentOp.title !== "" ? [
                    " · operation: ", h(Text, { key: "op", ...cx("bold") }, agentOp.title) ] : []),
                ...(def.shown ? [ " · detail: ", h(Text, { key: "detail", ...cx("bold") }, "definition (read-only)") ] : []) ]))),
        h(Box, { key: "keys1", ...cx("bar") },
            h(Text, cx("hint", dim && "dimmed"),
                "↑/↓/Left-Click: select agent · " +
                (entry !== null ? `a: ${entry.section === "active" ? "deactivate" : "activate"} agent · ` : "") +
                `d: show ${def.shown ? "log" : "definition"} · ${def.shown ? "Tab: next source · " : ""}` +
                "⇈/⇊/⇱/⇲: page/top/bottom · ⇧↑/⇧↓/Mouse-Wheel: scroll")),
        h(Box, { key: "keys2", ...cx("bar") },
            h(Text, cx("hint", dim && "dimmed"),
                `${fleet?.exists === true ? `F: ${fleet.running ? "restart" : "start"} fleet · ` : ""}v/V: ${ctx.cycleHint("agents")} · M: ${mouse ? "disable" : "enable"} mouse · ?: hide key hints · q: quit`))
    ]
}
