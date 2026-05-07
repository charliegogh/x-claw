import type { RouteObject } from 'react-router-dom'
import Login from '@/pages/account/login'
import Home from '@/pages/home'
import LayoutComponent from '@/layout'

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <LayoutComponent />,
    children: [
      { index: true, element: <Home /> }
    ]
  },
  {
    path: '/account/login',
    element: <Login />
  }
]
