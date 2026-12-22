# Shapeshift — LinkedIn post (draft)

I asked my phone to build a food scanner. Point the camera at a barcode, get the nutrition facts and the Nutri-Score.

About two minutes later it was running. Real camera, real data, native.

Then I asked for a Snake game, and now both sit side by side in an app library on my phone.

Meet Shapeshift: an app that builds apps, live, on your phone.

The backstory: I was fascinated by the DeepSeek Harness. It's built on Cordis and uses its own LLM to let you customise it, just by asking. I wanted to bring that experience to mobile.

So for the last couple of weeks I've been combining Cordis with React Native. Cordis' plugin system turns out to be a perfect fit: it lets me inject JavaScript code into a running app, on the fly. Add an LLM, and you get an app that can build apps by itself.

The first time I saw an app appear on my screen, it was a real wow moment.

Here's how it works:

Your phone runs the Shapeshift Studio app. A host service runs on your computer, and installing it takes one command.

You chat with your own coding agent: Claude Code, Codex, OpenCode, pi, Mistral Vibe, whatever you already use. The agent writes the app, the host compiles it, checks it for errors, and sends it back to your phone, where Cordis injects it live.

Seconds later, your app is running for real. Ask for a change, try it, undo it if you don't like it. Love it? Export it as a normal React Native project and release it yourself.

And because the Studio ships with native modules built in (camera, barcode scanning, web views, haptics, animations, gestures and more), the apps your agent writes aren't toy web views. They're real native apps.

You don't even have to put it into words. Attach a photo of a sketch on paper, a whiteboard or a screenshot of an app you like, and the agent builds from that.

Want to get a feel for it first? Open the Studio, tap the info icon on the Welcome screen and choose "Try the demo". No computer needed: it builds a food scanner, a Snake game and fireworks right on your phone. For your own ideas, connect the Studio to the host on your computer, and your agent takes it from there.

On iPhone, Shapeshift Studio is in the App Store: https://apps.apple.com/app/id6847282562

On Android, I need your help. Google only lets a new app into the Play Store after it has been tested by enough people for two weeks. So I'm looking for Android testers:

1. Join the tester group: https://groups.google.com/g/shapeshift-testers
2. Then install the test app: https://play.google.com/apps/testing/com.getshapeshift.shapeshiftstudio

Keep it installed for a couple of weeks and tell me what breaks. Every tester brings the Play Store release closer.

It's fully open source (Apache 2.0), so you can dig into the code or run it yourself:
GitHub: https://github.com/stnrd/shapeshift
Docs: https://getshapeshift.app

The part I find most interesting: the "compiler" of this loop isn't a build step. It's an agent, a plugin system, and a phone. It's a feedback loop where the app you're building is also the tool you're building it with.

What would you build first?

#AI #ReactNative #Cordis #AppBuilder #AndroidDev

---

## Notes

- Hook: the food scanner, then Snake, in the same order as the demo video. Body from the fuller original — hybrid.
- Short one–two sentence paragraphs with white space, per LinkedIn structure guidelines.
- No emoji, on request.
- Agent list includes Mistral Vibe as requested. pi and Mistral Vibe are coding agents in the terminal, like Claude Code: pi from Mario Zechner, Mistral Vibe from Mistral.
- The demo video (`apps/docs/public/demo.mp4`) captions the build as "about 1.5 minutes, sped up", so the hook says about two minutes, not 30 seconds. That caption is on the food scanner build.
- Images: the chat takes up to 4 photos, from the library or the camera. Every agent gets them, either directly or as files to read, but the model has to be able to see images.
- Checked against main on 2026-12-22: export merged (PR #2), iPhone app in the App Store, one-line install script, native feature list as in the README. The iPhone build is iPhone only, no iPad.
- Android tester link: the opt-in URL format is `https://play.google.com/apps/testing/<package>`. It only works for closed (or open) testing tracks, and only after the tester has joined the Google group linked to that track. The fastlane lanes point at the internal track, which uses email lists, not groups.

## Still missing / to consider before publishing

1. ~~A visual~~ — the demo video on the docs home page (`apps/docs/public/demo.mp4`). It follows the same order as the hook: food scanner, Snake, fireworks. It doesn't show attaching a sketch yet.
2. ~~License~~ — Apache 2.0.
3. ~~Personal "why"~~ — fascinated by how the DeepSeek Harness uses Cordis and its own LLM to customise itself; brought that to mobile with React Native; the wow moment of seeing apps appear.
4. ~~Hashtags~~ — #AI #ReactNative #Cordis #AppBuilder #AndroidDev.
5. ~~Try-it-yourself~~ — demo section added.
6. ~~Export and App Store~~ — export is merged, the iPhone app is live.
7. ~~Google group link~~ — https://groups.google.com/g/shapeshift-testers. Check that the closed testing track is published with that group so the opt-in link works.
8. Timing — post Tuesday–Thursday morning for a dev audience.
