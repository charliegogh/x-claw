import { Button, Form, Input, message } from 'antd'
import openx, { getCookie, setCookie } from 'openx-js-sdk'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { login } from '@/fetch/api'
import { useUser } from '@/UserContext'
import { AUTH_LOGIN_SUCCESS_EVENT, bridge } from '../../../../sdk/bridge'

type LoginFormValues = {
  Username: string
  Password: string
}

const toLowerCaseObjKey = <T extends Record<string, unknown>>(input: T) => {
  return Object.keys(input).reduce<Record<string, unknown>>((acc, key) => {
    acc[key.toLowerCase()] = input[key]
    return acc
  }, {})
}

const Login = () => {
  const [form] = Form.useForm<LoginFormValues>()
  const [confirmLoading, setConfirmLoading] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const { useLogin } = useUser()

  const searchParams = new URLSearchParams(location.search)
  const redirect = searchParams.get('redirect') || '/'
  const isEmbedded = searchParams.get('embedded') === '1'

  const handleSubmit = async() => {
    try {
      const values = await form.validateFields()
      setConfirmLoading(true)

      const clientIp = await openx.getUserIp()
      const response = await login({
        ...values,
        ClientIp: clientIp,
        LoginOrgAccount: false,
        clientId: getCookie('Ecp_ClientId') || 'j240621112100173757',
        FromId: ''
      })

      const result = toLowerCaseObjKey(response) as {
        success?: boolean
        message?: string
        content?: string
      }

      if (result.success && result.content) {
        // setCookie('LID', result.content)
        await useLogin()
        if (isEmbedded) {
          void bridge.$dispatch(AUTH_LOGIN_SUCCESS_EVENT, {
            source: 'auth',
            redirect,
            LID: result.content
          })
        }
        message.success('登录成功')
        navigate(redirect, { replace: true })
        return
      }

      message.error(result.message || '登录失败')
    } catch (error) {
      if (error instanceof Error && error.message) {
        message.error(error.message)
      }
    } finally {
      setConfirmLoading(false)
    }
  }

  return (
    <div className={isEmbedded ? 'h-full min-h-full bg-[#f5f7fb]' : 'h-screen'}>
      <div className={`flex items-center ${isEmbedded ? 'h-full min-h-full justify-center p-6' : 'h-full'}`}>
        <div className={`flex-1 ${isEmbedded ? 'max-w-[420px]' : 'bg-[#0183e1] px-[50px] py-[50px]'}`}>
          <div className={isEmbedded ? 'w-full rounded-[16px] bg-white p-[30px] shadow-[0_20px_60px_rgba(15,23,42,0.16)]' : 'ml-auto w-[350px] rounded-[5px] bg-white p-[30px]'}>
            <h3 className='mb-5 text-[19px] font-bold text-[#1e232e]'>登录</h3>
            <Form<LoginFormValues>
              form={form}
              layout='vertical'
              onFinish={handleSubmit}
              requiredMark={false}
            >
              <Form.Item
                name='Username'
                label='账号'
                rules={[{ required: true, message: '请输入账号' }]}
              >
                <Input
                  size='large'
                  placeholder='请输入用户名'
                  onPressEnter={() => void handleSubmit()}
                />
              </Form.Item>

              <Form.Item
                name='Password'
                label='密码'
                rules={[{ required: true, message: '请输入密码' }]}
              >
                <Input.Password
                  size='large'
                  placeholder='请输入密码'
                  onPressEnter={() => void handleSubmit()}
                />
              </Form.Item>

              <Button
                htmlType='submit'
                type='primary'
                loading={confirmLoading}
                className='mt-[22px] h-10 w-full'
              >
                登录
              </Button>
            </Form>
          </div>
        </div>
      </div>
    </div>
  )
}

export default Login
