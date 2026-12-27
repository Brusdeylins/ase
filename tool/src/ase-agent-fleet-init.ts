/*
**  Agentic Software Engineering (ASE)
**  Copyright (c) 2025-2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import { isScalar }                      from "yaml"
import textframe                         from "textframe"

import type Log                          from "./ase-lib-log.js"
import { Config }                        from "./ase-config-core.js"
import { configSchema }                  from "./ase-config-schema.js"
import { agentDefaults }                 from "./ase-agent-process.js"

/*  the state of the planned tasks per task lifecycle model, as estimated by the estimator  */
export const initPlanned: Record<string, string> = { solo: "OPEN", team: "PLANNING", enterprise: "PLANNED" }

/*  the initial configuration of a fleet (see "ase agent fleet init") for a task lifecycle
    model: the agent relay, the edit request agent, and the effort estimation agent for all
    models, plus the planning, implementation, qualification, and integration phase agents
    for "enterprise" resp. an ad-hoc implementation agent for "team" (as the built-in phase
    agents support "enterprise" only), while "solo" has no activity states and hence no
    phase agents at all  */
export const initConfig = (tool: string, lifecycle: string): string => [
    textframe`
    ##
    ##  ASE Agent Fleet Configuration
    ##  (for the "${lifecycle}" task lifecycle model)
    ##

    #   the agent relay, passing the live presence of the agents to the task boards
    #   (the options not given fall back to the configured "project.relay.url",
    #   "project.relay.crt", and "project.relay.key")
    relay:
        #address:       <addr>          # address to bind to
        #port:          <port>          # port to bind to
        #token:         <token>         # bearer token to expect
        #tls-cert:      <file>          # PEM certificate (chain) to serve HTTPS with
        #tls-key:       <file>          # PEM private key to serve HTTPS with

    #   the default options of all agents
    #   (each applied only to the agents supporting it, where an empty value omits it)
    default:
        tool:           ${tool.padEnd(16)}# agent tool ("claude", "copilot", or "codex")
        #model:         <model>         # model of the agent tool (or "<size>=<model>" pairs per "Effort:" size)
        #advisor:       <model>         # advisor model of the agent tool (like "model", unsupported by "copilot" and "codex")
        parallel:       1               # maximum number of tasks processed in parallel
        timeout:        60m             # maximum duration of processing a task (<number><unit> with unit "s", "m", or "h")
        #budget:        20              # maximum costs of processing a task in USD (a soft cap, unsupported by "codex")
        #repo:          <url>           # Git repository to clone temporarily for the tasks without "worktree"
        #tempdir:       <dir>           # directory for the temporary files like the clone of "repo"

    #   the editing request agent: processing the editing requests of the task boards
    editor:
        parallel:       1               # maximum number of tasks processed in parallel

    #   the effort estimation agent: estimating the effort of the unestimated tasks
    #   (${initPlanned[lifecycle]}, unclaimed), intended for their final estimation
    estimator:
        mode:           phase           # "phase" (unestimated planned tasks) or "request" (on request)
        parallel:       1               # maximum number of tasks processed in parallel

    #   the effort estimation request agent: (re-)estimating the effort of the tasks in any unfinished
    #   status on request (attached via "ase task request <id> estimate <prompt>"), intended for dry-runs
    #estimator-request:
    #    kind:           estimator       # agent kind
    #    mode:           request         # "phase" (unestimated planned tasks) or "request" (on request)
    #    parallel:       1               # maximum number of tasks processed in parallel

    #   the research request agent: researching a topic (or the plan itself) for the tasks in any
    #   unfinished status on request (attached via "ase task request <id> research [<topic>]"),
    #   intended for topic-driven research
    #researcher-request:
    #    kind:           researcher      # agent kind
    #    mode:           request         # "phase" (assigned tasks) or "request" (on request)
    #    parallel:       1               # maximum number of tasks processed in parallel
    `,
    lifecycle === "solo" ? textframe`
    #   no phase agents, as the "solo" task lifecycle model has no activity states: its tasks
    #   (OPEN > CLOSED) are driven interactively, while the agents above only assist on them
    ` : "",
    lifecycle === "team" ? textframe`
    #   the implementation phase agent (PLANNING > IMPLEMENTING > IMPLEMENTED), as an ad-hoc agent
    #   (as the built-in "implementer" supports the "enterprise" task lifecycle model only),
    #   claiming only the tasks explicitly assigned to "developer" (as the other ones in
    #   PLANNING are still planned), and stalling a task on failure (STALLED)
    developer:
        kind:           adhoc           # agent kind
        type:           phase           # processing type ("phase" or "request")
        lifecycle:      team            # supported task lifecycle model
        workdir:        changeset       # implement in the changeset of the task
        parallel:       1               # maximum number of tasks processed in parallel
        state:
            incoming:   PLANNING        # state of the tasks to claim
            activity:   IMPLEMENTING    # state during the processing
            success:    IMPLEMENTED     # state on success
            failure:    STALLED         # state on failure
        assign:
            required:   true            # claim only the tasks assigned to "developer"
        prompt:
            skill:      ase-task-implement
            args:       "--next DONE{?changeset-type=branch: --changeset worktree}{?changeset-worktree: --worktree {changeset-worktree}} {id}"
        success:
            criterion:  [ status ]      # success only on the move into IMPLEMENTED by the skill
        attach:
            changeset:  changeset       # kind of the attachment storing the change set snapshot
        finish:
            commit:     true            # commit and publish the work on a "branch:" changeset
    ` : "",
    lifecycle === "enterprise" ? textframe`
    #   the planning phase agents, each processing only the tasks explicitly assigned to it
    #   (DRAFTED > PLANNING > DRAFTED, unassigned afterwards)
    rebooter:                           # re-create the plan from scratch
        parallel:       1               # maximum number of tasks processed in parallel
    condenser:                          # compress the wording of the plan
        parallel:       1               # maximum number of tasks processed in parallel
    griller:                            # grill the plan with grounded, auto-chosen answers
        parallel:       1               # maximum number of tasks processed in parallel
    linter:                             # lint the plan with auto-applied corrections
        parallel:       1               # maximum number of tasks processed in parallel
    researcher:                         # research and ground the plan content
        mode:           phase           # "phase" (assigned tasks) or "request" (on request)
        parallel:       1               # maximum number of tasks processed in parallel

    #   the implementation phase agent (PLANNED > IMPLEMENTING > IMPLEMENTED)
    implementer:
        mode:           implement       # "implement" (into changeset), "compete" (into candidates), or "draft" (into attachment)
        parallel:       2               # maximum number of tasks processed in parallel
        #cwd:           <dir>           # working copy to run the agent tool in (relative to this file)
        #params:        { effort-wait: false }  # do not wait for the effort estimation (without "estimator")

    #   the qualification phase agent (IMPLEMENTED > QUALIFYING > IMPLEMENTED)
    qualifier:
        mode:           judge           # "judge" (verdict tag only), "qualify" (also decide status), or "select" (best candidate)
        parallel:       2               # maximum number of tasks processed in parallel

    #   the integration phase agent (QUALIFIED > INTEGRATING > INTEGRATED)
    integrator:
        mode:           squash          # Git integration operation ("merge", "rebase", or "squash")
    ` : "",
    textframe`
    #   an agent of a definition file ".ase/agents/<kind>.{yaml,ts,js}" of the project (or of
    #   the user) is configured by a section named after its kind (or with "kind: <kind>"),
    #   while an ad-hoc agent is entirely configured by its section (see "ase agent adhoc start"),
    #   e.g. one processing the requests "lint" (attached via "ase task request <id> lint <prompt>")
    #lint:
    #    kind:           adhoc           # agent kind
    #    type:           request         # processing type ("phase" or "request")
    #    #definition:    <file>          # YAML, TypeScript, or JavaScript definition file (relative to this file)
    #    #params:        { <name>: <value> } # values of the parameters declared by the definition
    #    prompt:
    #        text:       "Lint the source code of task {id} with focus on: {prompt}"
    #    success:
    #        criterion:  [ exit, clean ] # success criteria ("exit", "clean", "changed", ...)
    #    attach:
    #        output:     lint-report     # kind of the attachment storing the output
    `
].filter((block) => block !== "").join("\n")

/*  the agent tool and the task lifecycle model of an initial configuration, by default the
    configured ones  */
export const initOptions = (log: Log, opts: { tool?: string, lifecycle?: string } = {}): { tool: string, lifecycle: string } => {
    const tool = opts.tool ?? agentDefaults().tool
    if (opts.lifecycle !== undefined)
        return { tool, lifecycle: opts.lifecycle }
    const cfg = new Config("config", configSchema, log)
    cfg.read()
    const value = cfg.get("project.task.lifecycle")
    return { tool, lifecycle: String((isScalar(value) ? value.value : value) ?? "") || "solo" }
}
