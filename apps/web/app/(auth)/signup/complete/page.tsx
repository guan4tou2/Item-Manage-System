import { OAuthCompleteForm } from "@/features/auth/oauth-complete-form"

export default function SignupCompletePage() {
  return (
    <div className="w-full max-w-sm space-y-6">
      <OAuthCompleteForm />
    </div>
  )
}
