import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'

type LoginParams = {
  clientip: string
  ssoappid: string
  url: string
  loginshow: boolean
  lang: string
  message: string
  loginSuccessCallback?: (payload: {
    token: string
    response: any
    form?: Record<string, any>
    url: string
  }) => void | Promise<void>
}

type VueConstructorLike = {
  new (options: any): any
  use?: (plugin: any) => void
}

export type LoginVueWrapperRef = {
  open: () => Promise<void>
  close: () => void
}

declare global {
  interface Window {
    Vue?: VueConstructorLike
    login?: {
      default?: any
    }
    __login_script_installed__?: Record<string, boolean>
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-src="${src}"]`) as HTMLScriptElement | null

    if (existing) {
      if ((existing as any).__loaded__) {
        resolve()
        return
      }

      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => reject(new Error(`脚本加载失败: ${src}`)), { once: true })
      return
    }

    const script = document.createElement('script')
    script.src = src
    script.async = false
    script.setAttribute('data-src', src)

    script.onload = () => {
      (script as any).__loaded__ = true
      resolve()
    }

    script.onerror = () => {
      reject(new Error(`脚本加载失败: ${src}`))
    }

    document.head.appendChild(script)
  })
}

const LoginVueWrapper = forwardRef<
  LoginVueWrapperRef,
  {
    vueSrc?: string
    componentSrc?: string
    ssoappid?: string
    lang?: string
    message?: string
    loginSuccessCallback?:(payload: {
      token: string
      response: any
      form?: Record<string, any>
      url: string
    }) => void | Promise<void>
      }
      >((props, ref) => {
        const {
          vueSrc = 'https://piccachex.cnki.net/xai/js/vue.min.js',
          componentSrc = 'https://piccachex.cnki.net/dynamic/sdk/login.js',
          ssoappid = '',
          lang = 'zh',
          message = '',
          loginSuccessCallback = () => {}
        } = props
        console.log(props)

        const containerRef = useRef<HTMLDivElement | null>(null)
        const vueInstanceRef = useRef<any>(null)
        const initPromiseRef = useRef<Promise<void> | null>(null)

        const initVue = async() => {
          if (vueInstanceRef.current) return
          if (initPromiseRef.current) return initPromiseRef.current

          initPromiseRef.current = (async() => {
            if (!containerRef.current) {
              throw new Error('挂载容器不存在')
            }

            // 1. 加载 Vue runtime
            if (!window.Vue) {
              await loadScript(vueSrc)
            }

            if (!window.Vue) {
              throw new Error('Vue 加载失败，window.Vue 不存在')
            }

            // 2. 加载 login 插件
            window.__login_script_installed__ = window.__login_script_installed__ || {}

            if (!window.login?.default) {
              await loadScript(componentSrc)
            }

            const plugin = window.login?.default
            if (!plugin) {
              throw new Error('login 插件未挂载到 window.login.default')
            }

            // 3. 安装插件（只安装一次）
            if (!window.__login_script_installed__.login) {
              window.Vue.use?.(plugin)
              window.__login_script_installed__.login = true
            }

            // 4. 创建 Vue2 实例并挂载到 React 容器
            const vm = new window.Vue({
              data() {
                return {
                  params: {
                    clientip: '',
                    ssoappid,
                    url: window.location.href + '?action=login',
                    loginshow: false,
                    lang,
                    message,
                    loginSuccessCallback
                  } as LoginParams
                }
              },
              methods: {
                closeLogin(this: any) {
                  this.params.loginshow = false
                }
              },
              render(this: any, h: any) {
                return h('login-reg', {
                  props: this.params,
                  on: {
                    closelogin: this.closeLogin
                  }
                })
              }
            })

            vueInstanceRef.current = vm
            vm.$mount(containerRef.current)
          })()

          try {
            await initPromiseRef.current
          } finally {
            initPromiseRef.current = null
          }
        }

        useImperativeHandle(ref, () => ({
          async open() {
            await initVue()

            const vm = vueInstanceRef.current
            if (!vm) return

            vm.params.url = window.location.href
            vm.params.loginshow = true
          },

          close() {
            const vm = vueInstanceRef.current
            if (!vm) return

            vm.params.loginshow = false
          }
        }))

        useEffect(() => {
          return () => {
            if (vueInstanceRef.current) {
              vueInstanceRef.current.$destroy?.()
              vueInstanceRef.current = null
            }

            if (containerRef.current) {
              containerRef.current.innerHTML = ''
            }
          }
        }, [])

        return <div ref={containerRef} />
      })

LoginVueWrapper.displayName = 'LoginVueWrapper'

export default LoginVueWrapper
