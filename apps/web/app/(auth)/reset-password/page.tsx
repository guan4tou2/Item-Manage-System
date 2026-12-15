import type { Metadata } from "next"

import { ResetPasswordForm } from "@/features/auth/password-recovery-form"

export const metadata: Metadata = { referrer: "no-referrer" }

export default function ResetPasswordPage() {
  return <ResetPasswordForm />
}
