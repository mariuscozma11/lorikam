"use client"

import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"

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
  const recoveredPath = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (!orderReturnTo || recoveredPath.current === orderReturnTo) return
    recoveredPath.current = orderReturnTo
    // An email navigation may omit the Strict session cookie. Once the page
    // is open, a same-origin refresh can recover the existing session.
    router.refresh()
  }, [orderReturnTo, router])

  const [currentView, setCurrentView] = useState<LOGIN_VIEW>(
    LOGIN_VIEW.SIGN_IN
  )

  return (
    <div className="w-full flex justify-start px-8 py-8">
      {currentView === LOGIN_VIEW.SIGN_IN && (
        <Login setCurrentView={setCurrentView} orderReturnTo={orderReturnTo} />
      )}
      {currentView === LOGIN_VIEW.REGISTER && (
        <Register setCurrentView={setCurrentView} />
      )}
      {currentView === LOGIN_VIEW.FORGOT_PASSWORD && (
        <ForgotPassword setCurrentView={setCurrentView} />
      )}
    </div>
  )
}

export default LoginTemplate
