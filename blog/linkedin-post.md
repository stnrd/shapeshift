# ShapeShift — LinkedIn post (draft)

For the last couple of weeks I've been experimenting with Cordis and React Native.

It turns out Cordis' plugin system is a perfect fit for React Native: it lets me inject JavaScript code into a running app, on the fly.

Combine that with an LLM, and you get an app that can build apps by itself.

It's called ShapeShift. 🚀

Here's how it works:

Your phone runs the ShapeShift Studio app. A host service runs on your computer.

You chat with your own coding agent — Claude Code, Codex, OpenCode, Pi, Vibe, whatever you already use. The agent writes the app, the host compiles it, checks it for errors, and sends it back to your phone, where Cordis injects it live.

Seconds later, your app is running for real. Ask for a change, try it, undo it if you don't like it.

And because the Studio ships with a bunch of native modules bundled in — camera, native routing, and much more — the apps your agent writes aren't toy web views. They're real native apps.

Works on both Android and iOS.

When you're happy with what you built, you can export the app and take it with you.

It's fully open source: https://github.com/stnrd/shapeshift

Docs: https://getshapeshift.app/docs

The part I find most interesting: the "compiler" of this loop isn't a build step. It's an agent, a plugin system, and a phone — a feedback loop where the app you're building is also the tool you're building it with.

Would you use your phone to build apps? Curious what you'd build first. 👇

---

## Notes

- Intro kept close to the spoken version; serves as the hook (first ~210 chars before "see more").
- Short one–two sentence paragraphs with white space, per LinkedIn structure guidelines.
- Agent list includes Vibe as requested.

## Still missing / to consider before publishing

1. A visual — a short screen recording of an app being built live outperforms text-only.
2. One concrete example ("asked for a snake game, it appeared in 30 seconds") to lead the body.
3. Name the license if calling it open source.
4. One line of personal "why" to make it a story.
5. Optional: up to 3 hashtags (#ReactNative #AIAgents #OpenSource).
