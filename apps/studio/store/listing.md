# App Store listing: what is not in fastlane

The listing text, URLs, categories, review notes, age rating and screenshots live in
`apps/studio/fastlane/` and are pushed with `pnpm store:push` (fastlane deliver, see the
`Deliverfile`). Character limits: name and subtitle 30, promotional text 170, keywords 100,
description 4000.

This file keeps what deliver can't set, and the reasoning behind some answers.

## Set by hand in App Store Connect

| Field | Value |
|---|---|
| SKU | shapeshift-studio-ios (set when creating the app; can't change) |
| Price | Free |
| App Review contact | name, email and phone: kept out of this public repo. deliver leaves them as they are |
| Sign-in required | No (deliver sets this from `demo_user`/`demo_password`, which we don't have) |

Before submitting:
- The privacy policy URL (`https://www.getshapeshift.app/privacy`) must be live.
- Add the demo video link to `fastlane/metadata/review_information/notes.txt` once it exists:
  "A video of the full flow, including the computer side: <link>".
- What's New: none for the first version (App Store Connect has no such field then; deliver skips it).
  From the second version on, add `fastlane/metadata/en-US/release_notes.txt`.

## App Privacy questionnaire

Answer **"No, we do not collect data from this app."**

Why: Shapeshift has no servers, analytics or crash reporting. Messages and images go to the user's
own computer, and from there to the AI service the user picked, under the user's own account. The
demo's food scanner asks Open Food Facts for the barcode number only. None of that reaches you or
a partner of yours, which is what Apple's definition of "collect" covers.

## Age rating (`fastlane/rating_config.json`)

"None" / "No" to every question, except:
- **Unrestricted web access: Yes.** Plugins get a web view (`src/platform/webview.tsx`) with no
  restriction on which sites it opens. This raises the rating; answering No would be wrong as long
  as that is true. Restricting the web view to an allowlist would allow No.
- **Messaging and chat: No.** The chat is with the user's own coding agent, not with other people.
- **User-generated content: No.** Users build apps for themselves; nothing is shared with others.
