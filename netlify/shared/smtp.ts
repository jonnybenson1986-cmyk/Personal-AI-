// Sending through the owner's own Gmail, with an app password. (Node only: edge functions can't
// open mail connections, so this is used by a function.)
import nodemailer from "nodemailer"
import { type Email, EmailError, type Sender } from "./email.ts"

export async function sendWithGmail(email: Email, sender: Extract<Sender, { by: "gmail" }>, server: { host: string; port: number; secure: boolean; ignoreTLS?: boolean } = { host: "smtp.gmail.com", port: 465, secure: true }): Promise<void> {
  const mail = nodemailer.createTransport({ ...server, auth: { user: sender.user, pass: sender.password }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000, disableFileAccess: true, disableUrlAccess: true })
  try {
    await mail.sendMail({ from: sender.from, to: email.to, cc: email.cc, subject: email.subject, text: email.text })
  } catch (e) {
    const { code, responseCode, command } = e as { code?: string; responseCode?: number; command?: string }
    if (code === "EAUTH" || responseCode === 535) throw new EmailError("Gmail refused the app password. Check EMAIL_API_KEY and EMAIL_FROM on Netlify.")
    if (code === "EENVELOPE" || (responseCode && responseCode >= 500)) throw new EmailError("Gmail wouldn't accept that email. Check the addresses.")
    // Before the message itself was handed over, nothing can have gone.
    throw new EmailError("Gmail couldn't be reached.", !!command && !["CONN", "EHLO", "HELO", "AUTH", "MAIL FROM", "RCPT TO"].some((c) => command.startsWith(c)))
  } finally {
    mail.close()
  }
}
