# Filly Live

A CARE plugin for working in CARE by talking. Press Filly, say what you want ("open the vitals form, pulse 84, SpO2 97"), and Filly does it on the screen you are on.

- **Works on every staff page inside a facility.** It reads the screen the way a screen reader does, so new pages need no work here.
- **Fills clinical forms directly.** When a form opens, Filly is told every question in it: what kind of answer it takes, its unit, options and hints, and what an entry like a diagnosis, a medicine or an appointment needs. So you can just dictate. It never asks for something optional: only for what an entry can't do without, or what the form requires when you save. Answers go in through CARE's own form actions, which check every one. Symptoms, medicines and the like are added on the screen, a symptom together with the day it began.
- **Knows who you are.** It is told your name, username, role and facility as CARE has them, and today's date. So "write my name", "my appointments" and "next week" mean something, and a booking is with you unless you name someone else.
- **Quiet.** It doesn't say what you can see. It speaks to answer you, to ask for a yes, or when something didn't work.
- **Shows its work.** Filly's own mouse, in CARE's primary colour, flies to a control before it clicks, so you see what is about to be pressed, and the button in question gets a box around it. Fields keep CARE's own focus style.
- **Answers by hand on the page,** beside what they are about, without a card: one value is written large, a warning is amber, people and appointments get a line each, a summary is a short note. The key words are marked. They go on an empty spot. On a full page the part under them is blanked out softly. What Filly asks you, or can't do, is never written there but shown in its bubble.
- **Fast where it can be.** In Plan, plain requests like "open the medicines tab", "go back" or "save it" are done without asking the model. See "Plain requests" below.
- **Filly is the button.** Press it to start and to stop, or press Control + Option together and let go (Ctrl + Alt on Windows). Its face shows whether it is listening, thinking, working or speaking. What it heard is in the pill above it for a few seconds, so a misheard number is noticed before it is saved. What it asks or can't do appears in a small bubble. It stands still where motion is turned off or there is no graphics card.
- **Stands where you want it.** Drag Filly anywhere, or move it with the arrow keys. Its size, from 75 to 250 %, and the corner it stands in are also in the settings. It moves up by itself when CARE has buttons under it.
- **Draws and writes on the screen,** with a pen that only appears for that. Ask it to circle, underline, point at or write something, or to draw a simple picture. It is blue, or any colour you name: "circle it in orange". Pictures are rough: do not rely on one of an organ. It is like ink on glass: it changes nothing in CARE, you can click through the lines, and words go on an empty spot nearby. Drag any answer, note or picture to where you want it, or move it with the arrow keys. It stays there while the page scrolls. They all fade after 15 seconds, or as long as you set, and moving one starts that time again. To wipe one off sooner, ask, use the eraser, or move the mouse over it and press its ✕.
- **Sums up a patient or a list** when you ask, in a sentence or two, only from what CARE shows.
- **Saves only when you say so.** Say "save it" and a timer runs down on Filly's mouse for 3 seconds. Then it saves, unless you speak, move your mouse or cancel. "Discard it" and "resume it" work the same way for a draft. Anything else that changes a record waits for a yes, spoken or pressed. If a harmless-looking button turns out to save, CARE's request is held until then.
- **Stops when you do anything.** Speaking, clicking or typing interrupts it.
- **Two ways to understand you,** with the same tools, safety rules and look: **Live** and **Plan**. See below.
- **A menu on Filly,** behind the small button beside it or a right click: the language you speak, the microphone, uploading an audio file, and the recording history.
- **Works from a recording.** Upload one, of dictation or of a conversation with a patient, and Filly fills in the form that is open. With no form open it writes what matters on the screen. Every answer has to come from words in the recording, or it is left out. Nothing said in it counts as a request, so it never saves. Up to 30 minutes or 100 MB.
- **Keeps your last recordings,** to play or to use again, for example when the connection failed. Each shows how long it is, whether Filly got through it, and its session ID in CARE. They stay in the browser: 20 at most, for 48 hours.
- **Settings for each person,** under "Filly Live" in the menu with your name: show or hide Filly, its size and place, the shortcut, Live or Plan, the language you speak, microphone, spoken or only written answers, voice, how long notes stay, what "save it" does, and whether recordings are kept. They are kept with the user in CARE, except the microphone, which is kept in the browser.

## How it works

```
 clinician ──speech──▶ OpenAI Realtime ──"press e12"──▶ safety/gate ──▶ CARE's screen
           ◀──speech──     (WebRTC)     ◀─what changed──            ◀──
                              ▲
                     Medispeak opens and meters the call; it holds the key
```

That is Live. In Plan there is no voice model. The browser notices when you pause, and each step is an ordinary request to Medispeak:

```
 clinician ──speech──▶ browser cuts it at a pause ──▶ Medispeak: asr ──text──▶ Medispeak: structuring ──"press e12"──▶ safety/gate
                                                                                      ▲                                    │
                                                                                      └────────────what changed────────────┘
```

|                  | Live                           | Plan                                                            |
| ---------------- | ------------------------------ | --------------------------------------------------------------- |
| Models           | One voice model, `live`        | The `asr` and `structuring` models Medispeak has for other work |
| Provider         | OpenAI                         | Any that Medispeak supports                                     |
| Filly's answers  | Spoken and written, or written | Written                                                         |
| Interrupting     | At once                        | At once: a new sentence stops the step in progress              |
| Hears a sentence | While you speak                | About a second after you stop, with Sarvam                      |
| Network          | WebRTC has to be allowed       | Only HTTPS to Medispeak                                         |

**Plain requests** (Plan only, `src/agent/plain.ts`): "open" or "go to" with the name of exactly one of CARE's own buttons, links or tabs, "go back", "scroll down", "undo", "save it", "discard it", and a plain yes to a question. They skip the model, and it is told afterwards what was done. Anything less certain goes to the model, and so does every patient's name. They pass the same safety rules.

**Early writing:** what you say is written out at the first short pause, 0.3 seconds, and thrown away if you go on. So the words are there when the sentence is over, at 0.8 seconds. It costs extra speech requests, and is not done for more than 10 seconds of speech.

Plan also takes over by itself where Medispeak has no `live` model. Nothing of the conversation is kept in Medispeak: the browser sends it along with each step.

The model only proposes, in both. Fixed rules in `src/safety` decide, and the model cannot change them:

| Level     | Examples                                             | What happens                                                                                                    |
| --------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Free**  | Links, tabs, opening a form, typing                  | Done at once. If CARE then tries to save, that request is held and Filly asks                                   |
| **Ask**   | Save, Submit, Complete, any red button               | A question appears by the button. It goes ahead on a pressed Yes, or on a clear spoken yes that was written out |
| **Yours** | Delete, Discharge, Sign, and confirming one of those | Filly puts a box around the button. Only the clinician can press it                                             |

**The countdown** is for everyday steps (Save, Submit, Create, Update, Add, Register, Book, Discard, Resume), and starts only if the clinician's own words asked for it. "Save it" never discards or resumes a draft: those have to be named. The words count once. Red buttons, "Save and complete" and saves that a label hides always wait for a yes. When it is interrupted, it turns into a normal question.

**The right button:** to press something the model has to give both its reference and its name. If the two don't belong together, nothing is pressed. CARE's month calendar shows bare numbers, so Filly adds the weekday and the month to each day.

A yes counts for one question, on that page, for 30 seconds. The label rules (`risk.ts`) are written in English and work in every CARE language, because `src/safety/labels.ts` looks labels up in CARE's own translations. A button it can't place is asked about. In a panel that a question of a form opens, like the one for an appointment slot, Submit only puts the answer in the form, so it is free. `writes.ts` is what makes this safe when a label misleads: it sees every change CARE sends to its server while Filly is acting. Requests that only look something up are listed there as harmless; anything not listed waits for a yes.

| Folder        | What it does                                                                  |
| ------------- | ----------------------------------------------------------------------------- |
| `src/voice`   | The call: `live.ts` and `plan.ts` look the same to everything else            |
| `src/history` | Recordings kept in the browser                                                |
| `src/agent`   | Who is speaking, when to act, when to reply, and the instructions             |
| `src/page`    | Reads the screen, waits for CARE to finish, and acts on elements              |
| `src/safety`  | Decides what may be done. The linter lets only `gate.ts` import `page/act.ts` |
| `src/tools`   | What the model can ask for                                                    |
| `src/ui`      | Filly and its bubble and menu, the pointer, answers, drawings, settings       |

**Forms:** `src/tools/guide.ts` says what each kind of answer and entry needs, and what else it takes if it was said. Change it there when Filly should know more about a kind of question.

**Noticing speech in Plan** happens in the browser, with `@ricky0123/vad-web`. Its files are part of the build, in `vad/<versions>/`, so they come from where the plugin is hosted. Where Plan is on they are loaded once the page is idle, and a call starts at once. `public/_headers` lets browsers keep them for a year, as in `care_filly_fe`. Cloudflare Pages and Netlify read that file; on another host, send the same header for `/vad/*`. Silence never leaves the computer. An uploaded recording goes through the same detector, also in Live, and is sent in pieces of at most 28 seconds. Ten minutes were written out in 13 seconds with Sarvam.

**Colours:** Filly and its menu are green, as in `care_filly_fe`, and follow CARE's theme (`fillylive-care` in `src/style/index.css`). Its mouse has CARE's primary colour. What Filly writes on the page is blue, or the colour the clinician names.

**When OpenAI is busy** or its limit per minute is reached, Filly asks again up to four times, then says it got no answer. Long dictation uses about 100,000 tokens in half a minute, so check the account's limit before several people share it. In Plan every sentence, every step and many pauses are requests, so Medispeak's own limit per account counts too. By default that is 120 a minute, which is too low for a whole hospital on one account.

**The moving Filly** is the package `@ohcnetwork/care-filly-character`, drawn with `three`. It is loaded on its own, once the browser has nothing else to do.

## Turn it on

1. **Medispeak:** deploy the `live-voice-calls` change, then in its admin add the OpenAI key and assign `gpt-realtime-2.1` to the function `live`. See "Live voice" in Medispeak's `docs/configuration.md`. Plan needs no `live` model, only `asr` and a `structuring` model that can call functions, both of them fast. Of the ones tried, Sarvam's `saaras:v4` (about 0.4 seconds a sentence) and OpenAI's `gpt-6-luna` (about 0.9 seconds a step) were best. With Medispeak's option `plan_asr_mode: "translate"` Filly gets English whatever was spoken, so it also answers in English. See "Plan mode" there.
2. **CARE backend:** the `care_filly` plugin has to be installed and pointed at that Medispeak. It needs no changes. Users need its `can_use_filly` permission.
3. **CARE admin:** add a plugin with slug `care_fillylive_fe`:

```json
{
  "url": "https://<where this is hosted>/assets/remoteEntry.js",
  "name": "care_fillylive_fe",
  "config": {
    "MEDISPEAK_API_URL": "https://<medispeak>/api/v2",
    "FILLY_MODE": "plan",
    "FILLY_LANGUAGES": "en,hi,ml,ta",
    "FILLY_SPOKEN_YES": true,
    "FILLY_COUNTDOWN": 3,
    "FILLY_HISTORY": true
  }
}
```

`FILLY_MODE` is `plan` (default) or `live`. `FILLY_LANGUAGES` lists what clinicians speak there, as ISO 639-1 codes; add `kn` for Kannada or `mr` for Marathi. The menu offers only these, and a shorter list is understood better. Without it, the list is `REACT_FILLY_LANGUAGES` from when the plugin was built, else `en,hi,ml,ta`. Set `FILLY_SPOKEN_YES` to `false` where people nearby could answer for the clinician; then only the Yes button counts, and there is no countdown. `FILLY_COUNTDOWN` is in seconds, up to 15; `0` always asks. With `FILLY_HISTORY` set to `false` no recording is ever kept, whatever people choose.

These are the starting point for everyone. In their own settings people can choose the other mode and which of the languages they speak, and can make saving stricter than this but never looser (`src/lib/settings.ts`). Filly cannot see or change the settings page itself.

CARE has to be served over HTTPS, or browsers block the microphone.

## Before using it with real patients

- **Medicines.** Check every medicine, dose, frequency and duration on the screen before you save. In testing Filly once picked "twice a day" for "three times a day". That was fixed and tried again, but a model can still mishear.
- **Where speech goes.** In Live, the clinician's voice and the text on their screen go to OpenAI, together with their name, username, role and facility. For this service OpenAI lists processing in the US and EU, not India. Check this against your data rules first. In Plan the voice goes to the provider Medispeak has for `asr`, and all the rest to the one for `structuring`. Sarvam says it keeps data of Indian customers in India, but it stores recordings until you set its retention to zero days.
- **Recordings on shared computers.** The history holds patients' voices, unencrypted, in the browser of the computer that was used. Others see only their own in the menu, but anyone who can open the browser's storage can get at them. Set `FILLY_HISTORY` to `false` where that is not acceptable.
- **Recordings of conversations.** Tell patients, and ask them where your rules say so.
- **Languages.** OpenAI does not publish how well it does in Hindi, Malayalam, Tamil, Kannada or Marathi. Try it with real clinicians, and have native speakers check the yes-words in `src/safety/consent.ts`.

## Develop

```bash
npm install
npm start
```

This serves the plugin on http://localhost:10131 and rebuilds on every change. Reload CARE to see it.

### Test

The tests run against a CARE on http://localhost:4000 with its fixtures, and the plugin served by `npm start`:

```bash
npm test
```

They use a scripted model, on a real WebRTC call inside the browser for Live and with an artificial voice for Plan, so they need no OpenAI key. Everything a test would save is caught before it reaches CARE.
