
import React from 'react'
import { Navigate } from 'react-router-dom'
import { getCookie } from 'openx-js-sdk'

const isAuthenticated = (): boolean => {
  const token = getCookie('LID')
  return !!token
}

const PrivateRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  return isAuthenticated() ? <>{children}</> : <Navigate to='/' replace />
}

export default PrivateRoute
