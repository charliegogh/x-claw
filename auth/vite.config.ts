import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react-swc'
import tailwindcss from 'tailwindcss'
import autoprefixer from 'autoprefixer'
import viteCompression from 'vite-plugin-compression'
import vitePluginZipDist from 'vite-plugin-dist-zip'
import path from 'path'

export default defineConfig(({ mode }) => {
  return {
    envDir: path.resolve(__dirname, '../'),
    base: './',
    plugins: [
      react(),
      viteCompression({
        threshold: 1024 * 500, // 对大于500kb的文件进行压缩
        algorithm: 'gzip', // 采用的压缩算法，默认是 gzip
        ext: '.gz' // 生成的压缩包后缀
      }),
      vitePluginZipDist({ zipName: 'dist' })
    ],
    css: {
      postcss: {
        plugins: [
          tailwindcss,
          autoprefixer
        ]
      }
    },
    resolve: {
      alias: {
        '@': '/src'
      }
    },
    server: {
      port: 99,
      proxy: {
        '/proxy-ix': {
          target: 'https://xfat.cnki.net',
          ws: true,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/proxy-ix/, '')
        },
        '/proxy-sdk-jwt': {
          target: 'https://xtest.cnki.net/coreapi/api',
          ws: true,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/proxy-sdk-jwt/, '')
        },
        '/proxy-sdk-ip': {
          target: 'https://xtest.cnki.net/ip',
          ws: true,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/proxy-sdk-ip/, '')
        },
        '/proxy-login': {
          target: 'https://xfat.cnki.net/databus/credential/namepasswithcleartext/personalaccount',
          ws: true,
          changeOrigin: true,
          headers: {
            origin: 'https://x.cnki.net',
            referer: 'https://x.cnki.net'
          },
          rewrite: (path) => path.replace(/^\/proxy-login/, '/')
        }
      }
    }
  }
})

