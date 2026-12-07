# WhatsApp Cloud API setup

The app uses only the **official Meta WhatsApp Cloud API**. Until every step below is done and you
deliberately set `WHATSAPP_LIVE_SEND_APPROVED=yes`, nothing is sent.

## 1. Meta app and phone number

1. Create a Meta Business account (business.facebook.com) and verify the business if you plan to message more than a few people.
2. At developers.facebook.com → **My Apps → Create app** → type **Business** → add the **WhatsApp** product.
3. Under **WhatsApp → API Setup**:
   * Add a real phone number that is **not** registered in the regular WhatsApp app (or use the test number while trying things out).
   * Copy the **Phone number ID** → `WHATSAPP_PHONE_NUMBER_ID`.
4. Create a **permanent access token**: Business Settings → Users → **System users** → add an admin system user → *Generate token* for your app with permissions `whatsapp_business_messaging` and `whatsapp_business_management` → `WHATSAPP_ACCESS_TOKEN`.
5. App Settings → Basic → **App secret** → `WHATSAPP_APP_SECRET` (used to verify webhook signatures).

## 2. Message templates

Invitations and reminders reach guests who haven't written to you in the last 24 hours, so they **must** be approved templates.
In WhatsApp Manager → **Message templates** → create the two templates below (category **Utility**, language **Hebrew `he`**).
The names and language must match the Settings page (`wedding_invitation`, `wedding_reminder`, `he`).

### `wedding_invitation`

* **Header:** Image (sample: your invitation image)
* **Body** (6 parameters, in this order):

```
שלום {{1}}! 💍
{{2}} שמחים להזמין אותך לחתונה שלהם!
📅 {{3}} בשעה {{4}}
📍 {{5}}
{{6}}
נשמח לדעת אם תגיעו 🙏
```

* **Buttons:** three *Quick reply* buttons, in this order: `מגיעים 🎉`, `לא נוכל להגיע`, `עדיין לא יודעים`

The app fills: {{1}} guest first name · {{2}} couple names · {{3}} date · {{4}} time · {{5}} venue and address · {{6}} the custom message from Settings.
The quick-reply payloads (`rsvp_yes`, `rsvp_no`, `rsvp_maybe`) are attached automatically.

> If you omit the image header, leave the invitation image empty in Settings. The parameters sent must match the approved template exactly, or Meta rejects the message.

### `wedding_reminder`

```
היי {{1}} 😊
רק מזכירים – {{2}} מתחתנים ב{{3}}!
נשמח לאישור הגעה עד {{4}}.
תגיעו?
```

Buttons: the same three quick replies.

## 3. Webhook

Your app must be reachable over **HTTPS** (see [DEPLOYMENT.md](DEPLOYMENT.md)).

1. Choose a random `WHATSAPP_VERIFY_TOKEN` and put it in `.env`.
2. App dashboard → WhatsApp → **Configuration** → Webhook:
   * Callback URL: `https://YOUR_DOMAIN/api/webhooks/whatsapp`
   * Verify token: the same value
3. Click **Verify and save**, then **subscribe** to the `messages` field.

The endpoint answers the verification challenge, checks `X-Hub-Signature-256` on every POST, and returns quickly. Processing happens in the worker.

## 4. Consent (opt-in)

WhatsApp requires that people agree to receive messages from you. In this app:

* Guests are imported with consent **unknown** unless you tick "כל האורחים הסכימו…" or include a `הסכמה` column with `כן`.
* Invitations and reminders go **only** to guests with consent `GRANTED`.
* A guest who writes "הסירו אותי" / "STOP" is marked `OPTED_OUT`. They get one acknowledgement and are never messaged again.

## 5. Going live (explicit approval)

1. Start with `WHATSAPP_MODE=cloud` and leave `WHATSAPP_LIVE_SEND_APPROVED` **empty**. The UI shows a yellow warning banner and every send is refused.
2. Add yourself as a guest with your own number and consent.
3. Set `WHATSAPP_LIVE_SEND_APPROVED=yes` and restart the web and worker.
4. Invite **only yourself** first. The app asks you to type `שלח 1` to confirm. Check the template, the image, the buttons, and the full conversation.
5. Lower the daily message limit in Settings for the first real batch, then raise it.

To stop everything at any time: click the pause button at the top of the dashboard, or set `WHATSAPP_LIVE_SEND_APPROVED=` and restart.

## Limits to know

* New WhatsApp business numbers start with a limited number of unique recipients per 24h (messaging tier). It grows with quality. Keep `dailyMessageLimit` below your tier.
* Free-form replies are allowed only within 24 hours of the guest's last message. The app enforces this.
* Reply buttons: at most 3, with titles up to 20 characters (the app trims them).
