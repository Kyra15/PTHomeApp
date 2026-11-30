/** Explains to the clinician why an invite email wasn't sent, and what to do instead. */
export function emailProblem(error: string | null): string {
  if (error === 'not_configured') {
    return "The server has no email provider set up (RESEND_API_KEY is missing), so no email was sent. Share the code or link below yourself.";
  }
  return `The email couldn't be sent${error ? `: ${error}` : ''}. Share the code or link below yourself.`;
}
