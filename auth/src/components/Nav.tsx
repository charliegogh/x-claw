import React, { useEffect, useMemo, useState } from 'react'
import { Dropdown, Spin } from 'antd'
import type { MenuProps } from 'antd'
import { LoadingOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { getCookie } from 'openx-js-sdk'
import { handleLoginOut, useUser } from '@/UserContext'
import config from '@/config'

const Nav = () => {
  const { userInfo, useUserInfo } = useUser()
  const [loading, setLoading] = useState(true)
  const navigate = useNavigate()

  useEffect(() => {
    const loadUser = async() => {
      setLoading(true)
      await useUserInfo()
      setLoading(false)
    }

    void loadUser()
  }, [useUserInfo])

  const handleGoToLogin = () => {
    navigate('/account/login')
  }

  const lid = getCookie('LID')
  const displayName = userInfo?.dsName || userInfo?.nickName || userInfo?.realName || userInfo?.userName || '用户'
  const initial = useMemo(() => displayName.slice(0, 1).toUpperCase(), [displayName])

  const menuItems: MenuProps['items'] = [
    {
      key: 'profile',
      disabled: true,
      label: (
        <div className='py-1'>
          <div className='text-sm font-semibold text-[#1f2937]'>{displayName}</div>
          <div className='mt-1 text-xs text-[#94a3b8]'>知网研学账号</div>
        </div>
      )
    },
    {
      type: 'divider'
    },
    {
      key: 'logout',
      label: <span className='text-[14px] text-[#1f2937]'>退出登录</span>,
      onClick: handleLoginOut
    }
  ]

  return (
    <div className='

    shadow-[0_2px_12px_rgba(15,23,42,0.08)]
    fixed z-40 flex h-[48px] w-full items-center justify-between bg-white/92 px-4 backdrop-blur-sm transition-[height] duration-300 ease-in-out sm:h-[56px]'>
      <div className='flex items-center'>
        <a
          href='https://x.cnki.net/'
          target='_blank'
          rel='noreferrer'
          className='mobile-375:rounded mobile-375:mt-[0px] mobile-375:h-7 mobile-375:w-[28px] mobile-375:bg-[url(@/assets/images/logo-phone.png)] sm:mt-[3px] sm:h-8 sm:w-[128px] sm:bg-[url(@/assets/images/logo.png)]'
        />
        <div className='mx-6 hidden h-4 w-[1px] bg-[#d7deea] md:block' />
        <div className='hidden text-xl font-bold tracking-[-0.02em] text-[#24418e] md:block'>
          {config.title}
        </div>
      </div>

      <div className='flex items-center'>
        {!lid
          ? (
            <div
              role='button'
              tabIndex={0}
              className='cursor-pointer flex items-center h-9 border border-[#d7deea] px-4 text-sm text-[#334155] transition-colors hover:border-[#24418e] hover:text-[#24418e]'
              onClick={handleGoToLogin}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  handleGoToLogin()
                }
              }}
            >
              登录 / 注册
            </div>
            )
          : loading
              ? <Spin indicator={<LoadingOutlined spin />} />
              : (
                <Dropdown
                  className='cursor-pointer'
                  menu={{ items: menuItems }}
                  placement='bottomRight'
                  trigger={['click']}
                  overlayStyle={{ minWidth: 176 }}
                >
                  <div
                    role='button'
                    tabIndex={0}
                    className='group flex h-10 items-center gap-2 px-1 text-left'
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                      }
                    }}
                  >
                    {userInfo?.head
                      ? (
                        <img
                          className='h-8 w-8 rounded-full object-cover'
                          alt='avatar'
                          src={userInfo.head}
                        />
                        )
                      : (
                        <span className='flex h-8 w-8 items-center justify-center rounded-full bg-[#24418e] text-sm font-semibold text-white'>
                          {initial}
                        </span>
                        )}
                    <span className='max-w-[120px] overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium text-[#1f2937] transition-colors group-hover:text-[#24418e]'>
                      {displayName}
                    </span>
                    <i className='iconfont icon-Arrow-Small text-[12px] text-[#94a3b8] transition-colors group-hover:text-[#24418e]' />
                  </div>
                </Dropdown>
                )}
      </div>
    </div>
  )
}

export default Nav
