export function getURLParams(name: string): string
export function getURLParams(): Record<string, string>
export function getURLParams(name?: string): string | Record<string, string> {
  const searchPar = new URLSearchParams(window.location.search)
  const paramsObj: Record<string, string> = {}

  for (const [key, value] of searchPar.entries()) {
    paramsObj[key] = value
  }

  if (name) {
    return paramsObj[name] || ''
  }

  return paramsObj
}

export const copyToClipboard = (str: string, callback: (result: boolean) => void): void => {
  const el = document.createElement('textarea')
  el.value = str
  el.setAttribute('readonly', '')
  el.style.position = 'absolute'
  el.style.left = '-9999px'
  document.body.appendChild(el)

  const selected = document.getSelection()?.rangeCount ? document.getSelection()?.getRangeAt(0) : false
  el.select()
  const result = document.execCommand('copy')
  document.body.removeChild(el)

  if (selected) {
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(selected)
  }

  callback(result)
}

export const removeURLParameter = (name: string): void => {
  const url = new URL(window.location.href)
  url.searchParams.delete(name)
  const newUrl = url.toString()
  setTimeout(() => {
    window.history.replaceState(null, '', newUrl)
  }, 300)
}

export const setURLParams = (url: string, params: Record<string, string | number>) => {
  return `${url}?${Object.keys(params).map((key) => `${key}=${params[key]}`).join('&')}`
}
