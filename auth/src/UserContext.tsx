import React, { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import openx, { getCookie } from 'openx-js-sdk'
import { getUserInfo } from '@/fetch/api'
import env from '@/env'

interface UserInfo {
  userId?: string
  userName?: string
  nickName?: string
  realName?: string
  openId?: string
  head?: string
  dsName?: string
  [key: string]: unknown
}

interface UserContextType {
  userInfo: UserInfo | null
  useUserInfo: () => Promise<void>
  useLogin: () => Promise<void>
}

const UserContext = createContext<UserContextType | undefined>(undefined)

interface UserProviderProps {
  children: ReactNode
}

const desensitizedPhone = (value?: string) => {
  if (!value) {
    return ''
  }

  if (/^1\d{10}$/.test(value)) {
    return `${value.slice(0, 3)}****${value.slice(-4)}`
  }

  return value
}

const avatarBase = env === 'xtest'
  ? 'https://xtest.cnki.net/coreapi'
  : 'https://gateway.cnki.net/coreapi'

export const UserProvider = ({ children }: UserProviderProps) => {
  const [userInfo, setUserInfo] = useState<UserInfo>({})

  const useUserInfo = useCallback(async() => {
    const lid = getCookie('LID')
    if (!lid) {
      setUserInfo({})
      return
    }

    const res = await getUserInfo()
    if (res.code === 200 && res.content) {
      const content = res.content
      const nextUserInfo = {
        ...content,
        head: `${avatarBase}/api/image/avatar/${content.userId || ''}`,
        dsName: desensitizedPhone(content.nickName || content.realName || content.userName)
      }

      setUserInfo(nextUserInfo)
      if (content.userId) {
        localStorage.setItem('X_USERID_LAST', content.userId)
      }
      return
    }

    handleLoginOut()
  }, [])

  const useLogin = useCallback(async() => {
    const lid = getCookie('LID')
    if (!lid) {
      return
    }

    await useUserInfo()
  }, [useUserInfo])

  return (
    <UserContext.Provider value={{ userInfo, useUserInfo, useLogin }}>
      {children}
    </UserContext.Provider>
  )
}

export const useUser = (): UserContextType => {
  const context = useContext(UserContext)
  if (context === undefined) {
    throw new Error('useUser must be used within UserProvider')
  }
  return context
}

export const handleLoginOut = () => {
  openx.logOut()
  location.replace(location.pathname)
}
