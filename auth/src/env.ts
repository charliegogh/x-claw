type Env = 'xtest' | 'development' | 'production';
export default (import.meta.env.VITE_APP_ENV || 'development') as Env
