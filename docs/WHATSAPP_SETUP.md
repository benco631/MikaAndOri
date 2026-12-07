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
6. Optional: the **WhatsApp Business Account ID** (WhatsApp Manager → account overview) → `WHATSAPP_BUSINESS_ACCOUNT_ID`. The setup page uses it to show template approval status.
7. Keep `WHATSAPP_API_VERSION=v25.0` (supported until 2028-07-29). v23.0, the previous default, expires 2027-10-08.

The app refuses to start in cloud mode while `WHATSAPP_APP_SECRET` or `WHATSAPP_VERIFY_TOKEN` still hold the development placeholders.

## 2. Message templates

Invitations and reminders reach guests who haven't written to you in the last 24 hours, so they **must** be approved templates.
In WhatsApp Manager → **Message templates** → create the templates below (language **Hebrew `he`**): the four link templates for the default website flow, or the two legacy templates for the chatbot flow.

> **Category: expect Marketing.** Meta approves a template as *Utility* only if it is non-promotional **and** tied to something the recipient asked for or a transaction. A wedding invitation the guest did not request will most likely be approved (or re-categorised) as **Marketing**. In practice that means:
> * marketing per-message rates (Israel has its own rate card line);
> * Meta may withhold a marketing message to a person who receives many of them (error **131049**). The app marks the guest for attention; try again after 24 hours;
> * a guest can turn off marketing messages from businesses (error **131050**). Call them instead.
>
> Submitting as Utility is fine. If Meta disagrees, the template is approved as Marketing.
The names and language must match the Settings page. The campaigns page (📨 קמפיינים) shows the exact body text and parameters for the selected kind, ready to copy.

### Website flow (default): four link templates

Every template has the same button:

* **Button:** *Visit website*, type **Dynamic**, title `לאישור הגעה`, URL `https://YOUR_DOMAIN/rsvp/{{1}}`. Use the same domain as `APP_BASE_URL`. For the sample value, use any 43-character string.
* The app sends only the guest's token as the button parameter (`sub_type: "url"`, `index: "0"`). The full link never appears in the button parameter.
* If you also keep **"קישור בגוף ההודעה"** on in Settings, the body gets a 4th parameter with the full link (shown below as `{{4}}`). If you turn it off, remove `{{4}}` from the body. If you turn off the URL button in Settings, create the template without the button.

| Kind | Settings name (default) | Header | Body |
|---|---|---|---|
| Save the Date | `wedding_save_the_date` | Image (optional) | `שלום {{1}}! 💍` / `{{2}} מתחתנים ב{{3}} – שמרו את התאריך!` / `נשמח לדעת אם תוכלו להגיע: {{4}}` |
| Official invitation | `wedding_invitation` | Image | `שלום {{1}}! 💍` / `{{2}} שמחים להזמין אותך לחתונה שלהם ב{{3}}.` / `לאישור הגעה ולכל הפרטים: {{4}}` |
| Final confirmation | `wedding_final_confirmation` | none | `היי {{1}} 😊` / `החתונה של {{2}} מתקרבת ({{3}}).` / `נשמח לאישור סופי של מספר המגיעים: {{4}}` |
| Reminder | `wedding_reminder` | none | `היי {{1}} 😊` / `רק מזכירים – נשמח לאישור הגעה לחתונה של {{2}} עד {{3}}: {{4}}` |

(`/` = new line.) Parameters: {{1}} guest first name, {{2}} couple names, {{3}} the date, or date and time for the invitation, or the RSVP deadline for the reminder, {{4}} the personal link.

The image header is sent only when an invitation image is set. If you create the Save the Date template without an image, leave the image empty, or the parameters will not match.

Example of the button component the app sends (from Meta's *Send message templates* reference):

```json
{ "type": "button", "sub_type": "url", "index": "0", "parameters": [{ "type": "text", "text": "<token>" }] }
```

### Legacy chatbot flow (optional): `wedding_invitation`

Use this template only if you switch Settings → "אתר אישורי ההגעה" → flow to **chatbot**.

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

### Legacy chatbot flow: `wedding_reminder`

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

## 5. Going live: the setup page (🔌 חיבור וואטסאפ)

The setup page walks through four steps and shows the status of each one:

1. **פרטי חיבור.** A checklist of every `.env` value, the webhook URL to paste into Meta, whether the worker is running, and the time of the last signed webhook from Meta.
2. **בדיקת חיבור.** Read-only `GET` calls to the Graph API. They return the phone number, verified name, quality rating, and (with `WHATSAPP_BUSINESS_ACCOUNT_ID`) template status and category. No message is sent and nothing is billed.
3. **מצב בדיקה (safe test mode).** On by default. In cloud mode, messages go **only** to the numbers on the test list (up to 10). Everyone else is skipped, even if you select all guests and click send. From this card you can send a **test message**: the real invitation template with sample data, to one test number. It requires `WHATSAPP_LIVE_SEND_APPROVED=yes` and typing `שלח בדיקה`.
4. **Go-live checklist.** Turning test mode off requires typing `הפעלה מלאה`.

Recommended order:

1. Set `WHATSAPP_MODE=cloud` and leave `WHATSAPP_LIVE_SEND_APPROVED` **empty**. Restart, then run the connection check.
2. Send a message from your phone to the business number. The page should show "webhook התקבל".
3. Add your number to the test list, and add yourself as a guest with consent.
4. Set `WHATSAPP_LIVE_SEND_APPROVED=yes` and restart. Send the test message, then invite yourself (type `שלח 1`), open the link in the message and answer on the website.
5. Turn off test mode. Invite a small group first, then everyone.

Messages created while in simulator mode are stamped and **never** sent after switching to cloud mode. Stale simulator data cannot leak to real guests.

To stop everything at any time, do one of these:

* click the pause button at the top of the dashboard;
* set `WHATSAPP_SENDING=disabled` and restart. Nothing is sent, and the RSVP website keeps working;
* set `WHATSAPP_LIVE_SEND_APPROVED=` and restart.

## Limits and pricing to know (Meta documentation, reviewed December 2026)

* **Messaging limit:** a new business portfolio can message **250 unique people per 24h** outside the customer service window. The limit is shared by all numbers in the portfolio and rises (2,000 → 10,000 → …) with verification and good quality. The default `dailyMessageLimit` is therefore **250**. With 300 guests, the last invitations go out automatically the next day. Raise the limit only after Meta raises yours.
* **Pricing is per delivered message** (since July 2025): marketing, utility and authentication templates are charged by category and country.
* **Since 1 October 2026**, replies inside the 24h service window are free only for the first **1,000 per month per number**. Utility templates inside the window are charged too. The separate `dailyReplyLimit` (default 400 per day) caps conversation replies. Invitations and replies have separate budgets, so a busy invitation day never leaves a guest mid-conversation without an answer.
* Delivery failures show a Hebrew explanation on the guest page: 131026 not on WhatsApp, 131047 outside the 24h window, 132001 template not approved, 190 token expired, and others.
* Sending is **at-most-once**. If the app crashes or times out during the API call, it never resends blindly. The message is marked "לא ידוע אם הגיעה" for you to check.
* Free-form replies are allowed only within 24 hours of the guest's last message. The app enforces this.
* Reply buttons: at most 3, with titles up to 20 characters (the app trims them).
