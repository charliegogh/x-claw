import { useRoutes } from 'react-router-dom'
import { routes } from './routes'

const useAppRoutes = () => {
  return useRoutes([...routes])
}
export default useAppRoutes
