---
title: Projects
description: What a project is, and when to start a new one.
---

A **project** is one app on your phone. It has its own:

- **code**: the plugins the agent writes, in a git repo on your computer
- **checkpoints**: its own undo history
- **chat**: its own conversation with the agent
- **data**: what you entered in the app, kept apart on the phone

The host serves one project at a time, and the phone always shows that one. Your first project is
made for you, called "My app".

## One project or a new one?

**Keep building in the same project** when the change belongs to the app you have: a new screen, a
feature, a fix. One project can also hold several small apps: ask for an app library, and the
agent puts each one under its own icon, like the [demo](/guides/demo/) does.

**Start a new project** for something unrelated, or to try an idea without touching the app you
have. It starts empty, with a fresh chat.

## Working with projects

Type these in the Studio's chat or in the host's terminal:

```text
/project-new Recipes        make a new, empty project and switch to it
/project-list               show all projects; * is the current one
/project-open 2             switch back (by number or name)
/project-rename 2 Cookbook  rename one
/project-delete 2           delete one
```

When you switch, the phone stays paired. It loads the other project's app, checkpoints and chat,
and the agent restarts in that project. Switching back brings the first app back, with its data.
You can't switch while the agent is working on a change: wait for it to finish, or stop it.

Deleting a project deletes its app, checkpoints and chat from your computer, and its app data from
your phones: a phone that isn't connected does that the next time it connects. You can't undo it. If you
delete the current project, the host switches to the one you used before it.

## Related commands

These act on the current project only:

- `/clear` starts a new conversation. The app stays as it is.
- `/reset` removes every plugin, so the app starts from scratch. Undo brings them back.

To turn a project into an app of its own, see [Export your app](/guides/export/).

Projects live in `~/.shapeshift/projects/`. See [Commands](/reference/commands/) for the files on
disk.
