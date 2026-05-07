import openx from 'openx-js-sdk'
import env from '@/env'

console.log(env,'~~~');
openx.config({
  appId: import.meta.env.VITE_APP_ID,
  timeout: 10000,
  env: env === 'xtest' ? 'test' : (env ? 'development' : 'production'),
  tracker: false,
  verifyRealName: false,
  proxy: {
    '/proxy-sdk-jwt': {
      target: 'https://xtest.cnki.net/coreapi/api'
    },
    '/proxy-sdk-ip': {
      target: 'https://xtest.cnki.net/ip'
    },
    '/proxy-login': {
      target: 'https://xfat.cnki.net/databus/credential/namepasswithcleartext/personalaccount'
    }
  }
})
const getAction = openx.getAction
const postAction = openx.postAction
const fetch = openx

export { getAction, postAction, fetch }
