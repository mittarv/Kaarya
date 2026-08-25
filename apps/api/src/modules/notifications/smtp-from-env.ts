export const smtpFromEnvironment = (input: {
  host: string | undefined;
  port: number;
  user: string;
  pass: string;
  fromEmail: string;
  fromName: string;
}) => {
  if (!input.host && !(input.user && input.pass)) {
    return null;
  }

  return {
    host: input.host || "smtp.gmail.com",
    port: input.port,
    username: input.user,
    password: input.pass,
    fromEmail: input.fromEmail || input.user,
    fromName: input.fromName,
  };
};
