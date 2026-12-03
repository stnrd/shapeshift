# ShapeShift — LinkedIn post (draft)

I asked my phone to build a snake game. Nokia 3310 style.

30 seconds later it was running. Real, playable, native. 🐍

Meet ShapeShift: an app that builds apps, live, on your phone. 🚀

The backstory: for the last couple of weeks I've been experimenting with Cordis and React Native. It turns out Cordis' plugin system is a perfect fit for React Native — it lets me inject JavaScript code into a running app, on the fly. Combine that with an LLM, and you get an app that can build apps by itself.

The idea came from watching the DeepSeek Harness — which uses Cordis underneath — change its own functionality just by prompting it. Impressive. So I wondered: can we do this for React Native too? Can your app become just as fluid?

Turns out it can.

Here's how it works:

Your phone runs the ShapeShift Studio app. A host service runs on your computer.

You chat with your own coding agent — Claude Code, Codex, OpenCode, Pi, Vibe, whatever you already use. The agent writes the app, the host compiles it, checks it for errors, and sends it back to your phone, where Cordis injects it live.

Seconds later, your app is running for real. Ask for a change, try it, undo it if you don't like it. Love it? Export it and take it with you.

And because the Studio ships with a bunch of native modules bundled in — camera, native routing, and much more — the apps your agent writes aren't toy web views. They're real native apps.

Works on both Android and iOS.

It's fully open source (Apache 2.0):
🔗 https://github.com/stnrd/shapeshift
📖 https://getshapeshift.app/docs

The part I find most interesting: the "compiler" of this loop isn't a build step. It's an agent, a plugin system, and a phone — a feedback loop where the app you're building is also the tool you're building it with.

What would you build first? 👇

#ReactNative #AIAgents #OpenSource

---

## Notes

- Hook (snake game) from the punchier version; body from the fuller original — hybrid.
- Short one–two sentence paragraphs with white space, per LinkedIn structure guidelines.
- Agent list includes Vibe as requested.

## Still missing / to consider before publishing

1. ~~A visual~~ — in progress (short screen recording of an app being built live).
2. ~~Concrete example~~ — snake game, Nokia 3310 style, now the hook.
3. ~~License~~ — Apache 2.0.
4. ~~Personal "why"~~ — DeepSeek Harness / Cordis origin story, woven into the body.
5. ~~Hashtags~~ — added.
6. Timing — post Tuesday–Thursday morning for a dev audience.
