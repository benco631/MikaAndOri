/** Usage: npm run hash-password -- "my strong password"  → prints ADMIN_PASSWORD_HASH */
import bcrypt from "bcryptjs";

const pw = process.argv[2];
if (!pw || pw.length < 12) {
  console.error('Usage: npm run hash-password -- "a password of at least 12 characters"');
  process.exit(1);
}
const hash = bcrypt.hashSync(pw, 12);
// Escape $ for .env files read by docker compose
console.log(`ADMIN_PASSWORD_HASH='${hash}'`);
