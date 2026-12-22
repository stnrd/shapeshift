# Shapeshift — LinkedIn post (draft)

What if one mobile app could build other apps?

For the last couple of weeks, I've been experimenting with combining Cordis and React Native. Cordis' plugin system lets you inject JavaScript into a live app: an LLM writes the code, and the new app appears on your phone.

Meet Shapeshift.

Here's how it works:

Shapeshift has two parts: the Shapeshift Studio app on your phone, and the Shapeshift Host service on your computer, which installs with one command. The Host works with the coding agent of your choice, like Claude Code or Codex. You type a prompt on your phone, it goes to your computer, and the agent writes the code there. The Host then compiles it, checks it for errors and sends it to your phone, where Cordis injects it live.

Seconds later, your app is running for real. Ask for a change, try it, undo it if you don't like it. Love it? Export it as a normal React Native project and release it yourself.

Shapeshift Studio comes with a bunch of native modules, so the apps your agent writes can use things like the camera and haptics.

Want to try it yourself? Shapeshift Studio is available on the App Store: <https://apps.apple.com/app/id6847282562>

On Android, I need your help: I'm looking for testers to get Shapeshift Studio into the Play Store.

1. Join the tester group: <https://groups.google.com/g/shapeshift-testers>
2. Then install the test app: <https://play.google.com/apps/testing/com.getshapeshift.shapeshiftstudio>

It's fully open source (Apache 2.0), so you can start using it today:
GitHub: <https://github.com/stnrd/shapeshift>
Docs: <https://getshapeshift.app>

The part I find most interesting: the "compiler" of this loop isn't a build step. It's an agent, a plugin system, and a phone. It's a feedback loop where the app you're building is also the tool you're building it with.

I'd love to hear what you think. Give it a try, and let me know in the comments: what would you build first?

#AI #ReactNative #Cordis #AppBuilder

---

## Notes

- Hook: opens with the idea (an app that builds apps while it's running) and goes straight to Cordis + React Native. The backstory moved to the end, just before the closing question.
- Short one–two sentence paragraphs with white space, per LinkedIn structure guidelines.
- No emoji, on request.
- Kept simple on purpose: "client" (the Studio app) and "backend" (the host service on the computer); only two agents named as examples; native modules summed up with the camera as the example. The demo mode and attaching photos are left out.
- Checked against main on 2026-12-22: export merged (PR #2), iPhone app in the App Store, one-line install script, native feature list as in the README. The iPhone build is iPhone only, no iPad.
- Android tester link: the opt-in URL format is `https://play.google.com/apps/testing/<package>`. It only works for closed (or open) testing tracks, and only after the tester has joined the Google group linked to that track. The fastlane lanes point at the internal track, which uses email lists, not groups.

## Still missing / to consider before publishing

1. ~~A visual~~ — the demo video on the docs home page (`apps/docs/public/demo.mp4`). It shows a food scanner, Snake and fireworks being built.
2. ~~License~~ — Apache 2.0.
3. ~~Personal "why"~~ — fascinated by how the DeepSeek Harness uses Cordis and its own LLM to customise itself; brought that to mobile with React Native; the wow moment of seeing apps appear.
4. ~~Hashtags~~ — #AI #ReactNative #Cordis #AppBuilder #AndroidDev.
5. ~~Try-it-yourself~~ — "Want to try it yourself?" line leads into the App Store link.
6. ~~Export and App Store~~ — export is merged, the iPhone app is live.
7. ~~Google group link~~ — <https://groups.google.com/g/shapeshift-testers>. Check that the closed testing track is published with that group so the opt-in link works.
8. Timing — post Tuesday–Thursday morning for a dev audience.
