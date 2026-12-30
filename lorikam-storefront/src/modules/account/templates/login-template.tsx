"use client"

import { useRouter } from "next/navigation"
import { useEffect, useRef, useState, useTransition } from "react"

import ForgotPassword from "@modules/account/components/forgot-password"
import Login from "@modules/account/components/login"
import Register from "@modules/account/components/register"

export enum LOGIN_VIEW {
  SIGN_IN = "sign-in",
  REGISTER = "register",
  FORGOT_PASSWORD = "forgot-password",
}

const LoginTemplate = ({ orderReturnTo }: { orderReturnTo?: string }) => {
  const router = useRouter()
  const requestedPath = useRef<string | undefined>(undefined)
  const [recoveredPath, setRecoveredPath] = useState<string>()
  const [isRecovering, startRecovery] = useTransition()
  const waitForRecovery = !!orderReturnTo && (recoveredPath !== orderReturnTo || isRecovering)

  useEffect(() => {
    if (!orderReturnTo || requestedPath.current === orderReturnTo) return
    requestedPath.current = orderReturnTo
    // A cross-site link can omit the Strict cookie. Let the same-origin
    // refresh settle before the form can submit an overlapping server action.
    startRecovery(() => {
      router.refresh()
      setRecoveredPath(orderReturnTo)
    })
  }, [orderReturnTo, router])

  const [currentView, setCurrentView] = useState<LOGIN_VIEW>(
    LOGIN_VIEW.SIGN_IN
  )

  const form = (
    <>
      {currentView === LOGIN_VIEW.SIGN_IN && (
        <Login setCurrentView={setCurrentView} orderReturnTo={orderReturnTo} />
      )}
      {currentView === LOGIN_VIEW.REGISTER && (
        <Register setCurrentView={setCurrentView} />
      )}
      {currentView === LOGIN_VIEW.FORGOT_PASSWORD && (
        <ForgotPassword setCurrentView={setCurrentView} />
      )}
    </>
  )

  return (
    <div className="w-full flex justify-start px-8 py-8">
      {orderReturnTo ? (
        <fieldset
          className="contents"
          disabled={waitForRecovery}
          aria-busy={waitForRecovery}
          data-testid="account-login-session-gate"
        >
          {form}
        </fieldset>
      ) : form}
    </div>
  )
}

export default LoginTemplate
