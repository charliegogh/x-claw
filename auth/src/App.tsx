import { BrowserRouter as Router, useLocation } from 'react-router-dom'
import Login, { LoginVueWrapperRef } from '@/components/Login'
import { useEffect, useRef } from 'react'
import Nav from '@/components/Nav'
import useAppRoutes from '@/router'
import './styles/index.less'
import { AUTH_LOGIN_SUCCESS_EVENT, bridge } from '../../sdk/bridge'

const AppShell = () => {
  const location = useLocation()
  const hideNav = location.pathname.startsWith('/account/login')
  const routes = useAppRoutes()
  const isPro = import.meta.env.VITE_APP_ENV !== 'development'
  const loginRef = useRef<LoginVueWrapperRef>(null)
  useEffect(() => {
    if (isPro) {
      loginRef.current?.open()
    }
  }, [isPro])

  return (
    <div className='app-container min-h-screen bg-[#f4f7fb] text-slate-900'>
      {isPro ? (
        <Login
          ref={loginRef}
          ssoappid={import.meta.env.VITE_APP_ID}
          loginSuccessCallback={async(payload) => {
            void bridge.$dispatch(AUTH_LOGIN_SUCCESS_EVENT, {
              source: 'auth',
              ...payload
            })
          }}
        />
      ) : (
        <>
          {!hideNav && <Nav />}
          <div className={hideNav ? 'min-h-screen' : 'content-container pt-[48px] sm:pt-[56px]'}>
            {routes}
          </div>
        </>
      )}
    </div>
  )
}

const App = () => {
  return (
    <Router>
      <AppShell />
    </Router>
  )
}

export default App
