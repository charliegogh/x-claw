import React, { useRef } from 'react'
import LoginVueWrapper, { LoginVueWrapperRef } from '@/components/Login'
import { AUTH_LOGIN_SUCCESS_EVENT, bridge } from '../../../sdk';
const Home = () => {
  const loginRef = useRef<LoginVueWrapperRef>(null)
  return (
    <div>
      <button onClick={() => loginRef.current?.open()}>
        打开登录
      </button>

      <button onClick={() => loginRef.current?.close()}>
        关闭登录
      </button>

      <LoginVueWrapper
        ref={loginRef}
        loginSuccessCallback={async(payload) => {
          void bridge.$dispatch(AUTH_LOGIN_SUCCESS_EVENT, {
            source: 'auth',
            payload
          })
        }}
        ssoappid={import.meta.env.VITE_APP_ID}
      />
    </div>
  )
}

export default Home
