# Shapeshift — LinkedIn post (draft)

I asked my phone to build a food scanner. Point the camera at a barcode, get the nutrition facts and the Nutri-Score.

About two minutes later it was running. Real camera, real data, native. 🥫

Then I asked for a Snake game, and now both sit side by side in an app library on my phone. 🐍

Meet Shapeshift: an app that builds apps, live, on your phone. 🚀

The backstory: for the last couple of weeks I've been experimenting with Cordis and React Native. It turns out Cordis' plugin system is a perfect fit for React Native — it lets me inject JavaScript code into a running app, on the fly. Combine that with an LLM, and you get an app that can build apps by itself.

The idea came from watching the DeepSeek Harness — which uses Cordis underneath — change its own functionality just by prompting it. Impressive. So I wondered: can we do this for React Native too? Can your app become just as fluid?

Turns out it can.

Here's how it works:

Your phone runs the Shapeshift Studio app. A host service runs on your computer.

You chat with your own coding agent — Claude Code, Codex, OpenCode, pi, Mistral Vibe, whatever you already use. The agent writes the app, the host compiles it, checks it for errors, and sends it back to your phone, where Cordis injects it live.

Seconds later, your app is running for real. Ask for a change, try it, undo it if you don't like it. Love it? Export it and take it with you.

And because the Studio ships with a bunch of native modules bundled in — camera, native routing, and much more — the apps your agent writes aren't toy web views. They're real native apps.

You don't even have to put it into words. Attach a photo of a sketch on paper, a whiteboard or a screenshot of an app you like, and the agent builds from that. ✏️

Works on both Android and iOS.

Want to get a feel for it first? Open the Studio, tap the info icon on the Welcome screen and choose "Try the demo". No computer needed: it builds a food scanner, a Snake game and fireworks right on your phone. For your own ideas, connect the Studio to the host on your computer, and your agent takes it from there.

It's fully open source (Apache 2.0):
🔗 https://github.com/stnrd/shapeshift
📖 https://getshapeshift.app

The part I find most interesting: the "compiler" of this loop isn't a build step. It's an agent, a plugin system, and a phone — a feedback loop where the app you're building is also the tool you're building it with.

What would you build first? 👇

#ReactNative #AIAgents #OpenSource

---

## Notes

- Hook: the food scanner, then Snake, in the same order as the demo video. Body from the fuller original — hybrid.
- Short one–two sentence paragraphs with white space, per LinkedIn structure guidelines.
- Agent list includes Mistral Vibe as requested. pi and Mistral Vibe are coding agents in the terminal, like Claude Code: pi from Mario Zechner, Mistral Vibe from Mistral.
- The demo video (`apps/docs/public/demo.mp4`) captions the build as "about 1.5 minutes, sped up", so the hook says about two minutes, not 30 seconds. That caption is on the food scanner build.
- Images: the chat takes up to 4 photos, from the library or the camera. Every agent gets them, either directly or as files to read, but the model has to be able to see images.

## Still missing / to consider before publishing

1. ~~A visual~~ — the demo video on the docs home page (`apps/docs/public/demo.mp4`). It follows the same order as the hook: food scanner, Snake, fireworks. It doesn't show attaching a sketch yet.
2. ~~Concrete example~~ — the food scanner, then Snake, now the hook.
3. ~~License~~ — Apache 2.0.
4. ~~Personal "why"~~ — DeepSeek Harness / Cordis origin story, woven into the body.
5. ~~Hashtags~~ — added.
6. ~~Try-it-yourself~~ — demo section added.
7. Before posting: check that export is live and the apps are in the App Store and Google Play, since the post promises both.
8. Timing — post Tuesday–Thursday morning for a dev audience.
