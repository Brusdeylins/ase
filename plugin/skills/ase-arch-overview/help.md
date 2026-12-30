
##  NAME

`ase-arch-overview` - Show Architecture Overview

##  SYNOPSIS

`ase-arch-overview`
    [`--help`|`-h`]
    [`--deep`|`-d`]
    [*source-reference*]

##  DESCRIPTION

The `ase-arch-overview` skill shows the *current architecture* of the
referenced part of the code base as a *single picture*: its building
blocks with their responsibility and size, and the dependencies between
them with their number of imports, all *measured* in the source code.

The *weaknesses* of the architecture, like cycles, overloaded building
blocks, or tight coupling, are highlighted and numbered in the picture,
and explained in one sentence each below it. The picture is shown inline
in the terminal, if supported, and is available as an SVG file.

If the *source-reference* asks for *layers*, the picture is a *layer
model* instead, which shows only the dependencies violating the layering.

For a project with `black` boxing, the overview is suppressed entirely.

##  OPTIONS

-   `--deep`|`-d`:
    Take the weaknesses from a full architecture review via
    `ase-arch-analyze`, which takes longer. Each weakness then carries
    its finding id, like `overview-P1`, for planning its resolution via
    `ase-task-edit`.

##  ARGUMENTS

-   *source-reference*:
    A file, directory, or topic of the source code to show the
    architecture of. Default: the entire project.

##  SCENARIOS

-   You want to understand the architecture of an unfamiliar module
-   You want to see the weak spots of an architecture at a glance
-   You want a picture of the current architecture for a discussion

##  EXAMPLES

Show the architecture of a directory:

```text
❯ /ase-arch-overview src/core
```

Show the architecture of a topic:

```text
❯ /ase-arch-overview the authentication
```

Show the architecture of a directory as a layer model:

```text
❯ /ase-arch-overview src/core as layers
```

Show the architecture of a directory with the weaknesses of a full review:

```text
❯ /ase-arch-overview --deep src/core
```

##  SEE ALSO

[`ase-arch-analyze`](../ase-arch-analyze/help.md), [`ase-code-insight`](../ase-code-insight/help.md), [`ase-code-explain`](../ase-code-explain/help.md).
