import { login } from "@lib/data/customer"
import { safeAccountOrderPath, safeInvoicePath } from "@lib/util/account-order-path"
import { LOGIN_VIEW } from "@modules/account/templates/login-template"
import ErrorMessage from "@modules/checkout/components/error-message"
import { SubmitButton } from "@modules/checkout/components/submit-button"
import Input from "@modules/common/components/input"
import { useActionState } from "react"

type Props = {
  setCurrentView: (view: LOGIN_VIEW) => void
  orderReturnTo?: string
}

async function loginWithReturn(currentState: unknown, formData: FormData) {
  const result = await login(currentState, formData)
  if (typeof result === "object") {
    // The server validated the destination. A document navigation also works
    // when the destination is the current route served after a cross-site link.
    const target = safeAccountOrderPath(result.returnTo) ?? safeInvoicePath(result.returnTo)
    if (!target) return "Nu am putut deschide pagina cerută."
    window.location.replace(target)
    return
  }
  return result
}

const Login = ({ setCurrentView, orderReturnTo }: Props) => {
  const [result, formAction] = useActionState(orderReturnTo ? loginWithReturn : login, null)
  const message = typeof result === "string" ? result : null

  return (
    <div
      className="max-w-sm w-full flex flex-col items-center"
      data-testid="login-page"
    >
      <h1 className="text-large-semi uppercase mb-6">Bine ai revenit</h1>
      <p className="text-center text-base-regular text-ui-fg-base mb-8">
        Conectează-te pentru o experiență de cumpărături îmbunătățită.
      </p>
      <form className="w-full" action={formAction}>
        {orderReturnTo && <input type="hidden" name="orderReturnTo" value={orderReturnTo} />}
        <div className="flex flex-col w-full gap-y-2">
          <Input
            label="Email"
            name="email"
            type="email"
            title="Introdu o adresă de email validă."
            autoComplete="email"
            required
            data-testid="email-input"
          />
          <Input
            label="Parolă"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            data-testid="password-input"
          />
        </div>
        <div className="flex justify-end w-full mt-2">
          <button
            type="button"
            onClick={() => setCurrentView(LOGIN_VIEW.FORGOT_PASSWORD)}
            className="underline text-ui-fg-base text-small-regular"
            data-testid="forgot-password-button"
          >
            Ai uitat parola?
          </button>
        </div>
        <ErrorMessage error={message} data-testid="login-error-message" />
        <SubmitButton data-testid="sign-in-button" className="w-full mt-6">
          Conectează-te
        </SubmitButton>
      </form>
      <span className="text-center text-ui-fg-base text-small-regular mt-6">
        Nu ai cont?{" "}
        <button
          onClick={() => setCurrentView(LOGIN_VIEW.REGISTER)}
          className="underline"
          data-testid="register-button"
        >
          Înscrie-te
        </button>
        .
      </span>
    </div>
  )
}

export default Login
