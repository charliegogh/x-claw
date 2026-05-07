import { getAction, postAction } from '@/fetch'

export type LoginPayload = {
  Username: string
  Password: string
  ClientIp: string
  LoginOrgAccount: boolean
  clientId: string
  FromId: string
}

export type LoginResponse = {
  success?: boolean
  message?: string
  content?: string
  [key: string]: unknown
}

export type UserInfoResponse = {
  code?: number
  message?: string
  content?: {
    userId?: string
    userName?: string
    nickName?: string
    realName?: string
    openId?: string
    [key: string]: unknown
  }
  [key: string]: unknown
}

export const login = async(payload: LoginPayload): Promise<LoginResponse> => {
  return await postAction<LoginResponse>(
    '/proxy-login',
    payload,
    {
      withCredentials: true,
      skipAccessToken: true
    } as never
  )
}

export const getUserInfo = async(): Promise<UserInfoResponse> => {
  return await getAction<UserInfoResponse>(
    '/proxy-ix/psmc/user/getUserInfo'
  )
}
