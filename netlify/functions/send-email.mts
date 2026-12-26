// Sends one email the owner has approved. All the rules are in ../shared/email.ts.
import { blobEmailStore } from "../shared/blobstore.ts"
import { sendEmail } from "../shared/email.ts"
import { visitorIp } from "../shared/limit.ts"
import { sendWithGmail } from "../shared/smtp.ts"

// No custom path: the built-in /.netlify/functions/send-email address is never caught by redirects.
export default (req: Request, context: { ip?: string }) => sendEmail(req, { env: (name) => Netlify.env.get(name), store: blobEmailStore(), ip: visitorIp(req, context.ip), gmail: sendWithGmail })
