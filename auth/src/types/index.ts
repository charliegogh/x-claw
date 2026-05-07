export type FetchMethod = 'GET' | 'POST'

export interface FetchOptions {
  url: string
  method?: FetchMethod
  data?: Record<string, unknown> | FormData
  headers?: Record<string, string>
  authorization?: boolean
  fromX?: boolean
}

export interface Types {
  // 类型定义入口
  FetchMethod: FetchMethod
  FetchOptions: FetchOptions
}
