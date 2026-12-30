---
name: ase-arch-overview
argument-hint: "[--help|-h] [--deep|-d] [<source-reference>]"
description: >
    Show the current architecture of a part of the code base as a single
    picture: its building blocks, their measured dependencies, and its
    numbered weaknesses. Use when the user wants to "see", "draw", or
    "visualize" the architecture or its weak spots.
user-invocable: true
disable-model-invocation: false
effort: high
allowed-tools:
    - "Bash(wc *)"
    - "Bash(ls *)"
    - "Bash(grep *)"
    - "Bash(sort *)"
    - "Bash(uniq *)"
    - "Bash(head *)"
    - "Bash(git ls-files *)"
    - "Bash(git grep *)"
    - "Bash(ase util diagram *)"
    - "Read"
    - "Write"
    - "Agent"
---

@${CLAUDE_SKILL_DIR}/../../meta/ase-control.md
@${CLAUDE_SKILL_DIR}/../../meta/ase-control-subagent.md
@${CLAUDE_SKILL_DIR}/../../meta/ase-skill.md
@${CLAUDE_SKILL_DIR}/../../meta/ase-skill-hint.md
@${CLAUDE_SKILL_DIR}/../../meta/ase-skill-tracking.md
@${CLAUDE_SKILL_DIR}/../../meta/ase-skill-boxing.md
@${CLAUDE_SKILL_DIR}/../../meta/ase-getopt.md

<purpose name="ase-arch-overview">
Show Architecture Overview
</purpose>

<expand name="getopt"
    arg1="ase-arch-overview"
    arg2="--deep|-d">
    $ARGUMENTS
</expand>

<objective>
With the mindset of an *expert-level software architect*, show the
*current* architecture of <getopt-arguments/>, including its *weaknesses*,
as a single picture which a reader *not* knowing the code understands.
</objective>

<flow>
1.  <step id="STEP 1: Measure Architecture">

    <if condition="<ase-project-boxing/> is equal `black`">

    The project source artifacts are classified as a *black box*, so
    the user does *not* want them inspected. Do *not* read any source,
    only output the following <template/> and then *SKIP* the remaining
    steps STEP 2 and STEP 3:

    <template>
    ⧉ **ASE**: **ARCHITECTURE OVERVIEW**: *suppressed* (`project.boxing` is `black`)
    </template>

    </if>

    1.  Determine the source files of <getopt-arguments/>, which is a path
        or a topic. If it is empty, use the entire project.

    2.  Group these files into *3 to 7* building blocks by their
        *responsibility*, following the layers or modules the project
        itself declares. Include the most important blocks *outside* of
        <getopt-arguments/> which it uses or which use it.

    3.  *Measure* the number of files and lines of every block, and the
        number of imports between every two blocks, by commands, counting
        every pair of an importing and an imported file *once*, including
        type-only imports. *Never* estimate a number.

    4.  <if condition="<getopt-option-deep/> is equal `true`">
        Let the entire architecture be reviewed by the following `Agent`
        tool call, and take its *at most 6* most severe findings, except
        for the ones of severity `ACCEPTED`, as the *weaknesses*, each with
        its id. Correct the building blocks of item 2 if the report shows
        a structure closer to the code. If the call fails, state this
        in the output of STEP 3 and continue without `--deep`:

        ```text
        Agent(
            description:       "Architecture Review",
            subagent_type:     "general-purpose",
            prompt:            "Invoke the skill ase:ase-arch-analyze via the Skill tool with the arguments: --prefix overview <getopt-arguments/>. Return its complete report verbatim.",
            run_in_background: false
        )
        ```
        </if>

        <else>
        Find the *weaknesses* visible at this level, *at most 4*, the most
        severe ones first:

        -   *cycle*: blocks depend on each other
        -   *wrong direction*: a lower block depends on a higher one, or
            a block is bypassed
        -   *overload*: a block or file carries several responsibilities
        -   *tight coupling*: a block uses the internals of another one at
            many places
        -   *duplication*: several blocks carry the same responsibility

        *Read* the code behind every weakness before you report it, and
        drop the ones which the code does not confirm or the project
        documentation justifies. A number alone is *not* a weakness. Do
        *not* invent any weakness if there is none.
        </else>

    Do not output anything in this step.
    </step>

2.  <step id="STEP 2: Draw Picture">

    1.  Set <base/> to `/tmp/ase-arch-overview-<ase-session-id/>-<n/>`,
        with <n/> counting the pictures of this session, and write the
        following D2 specification into the file `<base/>.d2` with the
        `Write` tool:

        ```text
        direction: down
        style.fill: "#ffffff"
        classes: {
            grid: { label: ""; grid-rows: <rows/>; grid-columns: <columns/>; horizontal-gap: 110; vertical-gap: 80
                    style: { fill: transparent; stroke: transparent } }
            none: { label: ""; style.opacity: 0 }
            weak: { style: { fill: "#b06820"; stroke: "#955200"; font-color: "#ffffff" } }
            weak-link: { style: { stroke: "#b06820"; stroke-width: 4; font-size: 18; font-color: "#b06820"; bold: true } }
        }
        title: |md
            # <title/>
            <legend/>
        | { near: top-center }
        arch: { class: grid
            none1.class: none
            <block-id/>: "<name/>\n<responsibility/>\n<files/>, <lines/>"
            none2.class: none
            <block-id/>: "[1] <name/>\n<responsibility/>\n<files/>, <lines/>" { class: weak }
            <block-id/> -> <block-id/>: <imports/>
            <block-id/> -> <block-id/>: "[2] <imports/>" { class: weak-link }
            <block-id/> <-> <block-id/>: "[3] <imports/> / <imports/>" { class: weak-link }
        }
        weaknesses: |md
            **[1] <weakness/>** <consequence/>

            **[2] <weakness/>** <consequence/>
        | { near: bottom-center }
        ```

        Hints:

        -   The cells of the grid are filled *row by row* in the order of
            the blocks, with `none` cells as the empty ones. Place the
            using blocks *above* the used ones, blocks of the same level
            *side by side*, and a single block of a row in the *middle*,
            with at most 3 columns.

        -   Draw arrows *only* between blocks which are neighbors in the
            grid (also diagonally), as the arrows are straight lines, and
            place the blocks accordingly. Leave out all other dependencies,
            except for a weakness, and remember them as <omitted/>.

        -   If <getopt-arguments/> asks for *layers*, draw a *layer model*
            instead: set `grid-rows` to the number of layers and
            `grid-columns` to `1`, with the highest layer first, one block
            per layer (without `none` cells), and several blocks of a
            layer in a container with `{ label: ""; grid-rows: 1 }`. Draw
            *only* the arrows which violate the layering, i.e., which
            point upwards, all as `weak-link`, labeled by their number only.

        -   Set <legend/> to an explanation of the numbers at the arrows
            and of the orange color in *one line* of at most 90 characters.

        -   Write all texts in the language of the conversation, in simple
            words, with <responsibility/> of at most 5 words, and
            <weakness/> and <consequence/> of one sentence of at most 10
            words each.

        -   Mark *only* the weaknesses with the classes `weak` and
            `weak-link`, each with its number, and set *no* other colors.
            Without any weakness, state this in `weaknesses`.

    2.  Render it with the following command, and correct the
        specification on an error:

        ```
        ase util diagram -l d2 -f svg -t light -T "#336699 #b06820" -i <base/>.d2 > <base/>.svg
        ```

    3.  Call the `ase_rasterize` tool of the `ase` MCP server with `file:
        "<base/>.svg"` and look at the picture. If an arrow runs
        across a block, or a label is cut off or covered, correct the
        specification and render it again, *at most 2 times*.

    Do not output anything in this step.
    </step>

3.  <step id="STEP 3: Show Picture">

    1.  If the tool `mcp__ase__ase_mods_render_image` is listed among your
        tools or deferred tools (if deferred, first load it via
        `ToolSearch`), call it with `file: "<base/>.svg"`.

    2.  Only output the following <template/>, with one bullet point per
        weakness (and none without any), and with the last line only if
        <omitted/> is not empty, and with <id/> (like `overview-P1`) only
        for <getopt-option-deep/> equal `true`:

        <template>
        ⧉ **ASE**: **ARCHITECTURE OVERVIEW**: `<base/>.svg`

        -   **[<n/>] <weakness/>** (<id/>, `<filename/>:<line-number/>`)

        *Not drawn*: <omitted/>
        </template>

    3.  Finally, give a final hint by expanding the following (which,
        depending on the configured <ase-guidance-level/>, may expand into
        nothing and hence emit no output at all):

        <if condition="<getopt-option-deep/> is equal `true`">
        <ase-tpl-hint level="normal">
        To resolve a weakness, plan it via `/ase-task-edit <id/>`.
        </ase-tpl-hint>
        </if>
        <else>
        <ase-tpl-hint level="normal">
        For the weaknesses of a full architecture review, use the option `--deep`.
        </ase-tpl-hint>
        </else>

    </step>
</flow>
