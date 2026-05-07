import { createRoot } from 'react-dom/client'
import App from './App'
import { ConfigProvider } from 'antd'
import zhCN from 'antd/es/locale/zh_CN'
import { UserProvider } from './UserContext'
import { fetch } from '@/fetch'

const rootElement = document.getElementById('root') as HTMLElement
const root = createRoot(rootElement)

const renderApp = () => {
  root.render(
    <ConfigProvider locale={zhCN}
      theme={{
        cssVar: { prefix: 'x', key: 'x' },
        hashed: false
      }}
    >
      <UserProvider>
        <App></App>
      </UserProvider>
    </ConfigProvider>
  )
}

void (async() => {
  try {
    await fetch.ready()
  } catch (error) {
    console.error('openx ready failed:', error)
  } finally {
    renderApp()
  }
})()
