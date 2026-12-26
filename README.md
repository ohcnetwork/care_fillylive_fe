# CARE Filly Live

Work in CARE by talking. Press Filly, say what you want, and Filly does it on the screen you are on: it opens pages, fills in forms, answers questions about the patient and saves when you say so. Your hands stay free for the patient.

![Filly fills in a vitals form in CARE while the clinician dictates](https://raw.githubusercontent.com/ohcnetwork/care_fillylive_fe/main/docs/screenshots/form.png)

## What you can do

- **Get around.** "Open the medicines tab", "go back", "open the vitals form".
- **Dictate a form.** "Pulse 84, oxygen 97, pain is mild." The values go in while you are still talking.
- **Add symptoms, diagnoses, tests and medicines.** "Paracetamol 500, twice a day for five days, after food." The name alone is enough: CARE shows what is missing when you save. If several fit, Filly asks which one.
- **Book a visit.** "Book the next visit for next Wednesday at 11:30." Filly finds a free slot in CARE.
- **Ask about the patient.** "What was his last blood pressure?" or "Sum this up." The answer is written on the page, next to what it is about.
- **Point and draw.** "Where do I enter the blood sugar?" or "Circle the symptoms in orange."
- **Use a recording.** Upload one of your dictation, or of a conversation with the patient, and Filly fills in the form that is open.

Filly understands English, Hindi, Malayalam, Tamil, Kannada and Marathi. Your hospital chooses which of them to offer.

![Filly writes the answer to a question on the patient's overview](https://raw.githubusercontent.com/ohcnetwork/care_fillylive_fe/main/docs/screenshots/answer.png)

## You stay in control

- **Nothing is saved until you say so.** Say "save it" and a timer runs for 3 seconds on Filly's mouse. Speak, move your mouse or press Cancel to stop it.
- **Filly asks before anything bigger.** Completing a visit, for example, waits for your yes.
- **Some buttons are only yours.** Filly shows you Delete, Discharge and Sign, but never presses them.
- **Stop it any time.** Say "stop" or "wait", or just click or type.
- **"Undo that"** puts back what Filly filled in. An entry added to a list, like a medicine, has to be taken out in its row.

![A timer runs on Filly's mouse before it presses Save Changes](https://raw.githubusercontent.com/ohcnetwork/care_fillylive_fe/main/docs/screenshots/save.png)

## Good to know

- **Check before you save,** above all medicines, doses and how long to take them. Filly can mishear.
- **Start and stop** with a click on Filly, or press ⌃ and ⌥ together and let go (Ctrl and Alt on Windows).
- **Right click Filly** for the language, the microphone, uploading a recording and your last recordings. On a phone, use the small button on Filly.
- **Make it yours.** Drag Filly and its notes anywhere. Its size, how long notes stay and how saving works are under **Filly Live**, in the menu with your name.
- **Filly makes no sound.** It writes only what you can't already see.
- **Your last 20 recordings** stay in your browser for 48 hours, so you can play them or use them again. You can turn this off.

## Getting started

CARE Filly Live needs CARE 3.1 or later, the `care_filly` plugin in CARE's backend, and a [Medispeak](https://github.com/medispeak/backend) server, which holds the keys of the AI providers.

1. Whoever runs your servers sets up Medispeak and `care_filly`. See [Turn it on](https://github.com/ohcnetwork/care_fillylive_fe/blob/main/DEVELOPMENT.md#turn-it-on).
2. A CARE administrator adds the plugin in CARE and chooses the languages.
3. Staff find Filly at the bottom right of every page of their facility. Only those who are allowed to use it can start a call.

**Before you use it with real patients,** read [what to check first](https://github.com/ohcnetwork/care_fillylive_fe/blob/main/DEVELOPMENT.md#before-using-it-with-real-patients). What clinicians say, and the text on their screen, goes to the AI providers that your Medispeak uses.

---

For developers: [DEVELOPMENT.md](https://github.com/ohcnetwork/care_fillylive_fe/blob/main/DEVELOPMENT.md) covers how it works, setup, configuration and testing. Licensed under MIT.
