import nodemailer from "nodemailer";

const [from, to] = process.argv.slice(2);
if (!from || !to) {
  console.error("Usage: tsx src/scripts/send-test-leave-email.ts <employee-email> <leave-email>");
  process.exit(1);
}
const port = Number(process.env.LEAVE_EMAIL_SMTP_PORT || 2525);
const transport = nodemailer.createTransport({
  host: "127.0.0.1",
  port,
  secure: false,
  ignoreTLS: true,
});
try {
  await transport.sendMail({
    from,
    to,
    subject: "Leave request",
    text: "Leave type: Sick Leave\nDates: tomorrow",
  });
  console.log("Test email accepted. Check Leave & Attendance → Leave by email for the result.");
} finally {
  transport.close();
}
