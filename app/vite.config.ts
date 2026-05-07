import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import viteCompression from 'vite-plugin-compression'
import vitePluginZipDist from 'vite-plugin-dist-zip'

const devPort = 5175;
const katexVersion = process.env.npm_package_dependencies_katex?.replace(/^[~^]/, '') || '0.16.0';

export default defineConfig({
  envDir: path.resolve(__dirname, '../'),
  define: {
    __VERSION__: JSON.stringify(katexVersion),
  },
  plugins: [
    react(),
    viteCompression({
      threshold: 1024 * 500, // 对大于500kb的文件进行压缩
      algorithm: 'gzip', // 采用的压缩算法，默认是 gzip
      ext: '.gz' // 生成的压缩包后缀
    }),
    vitePluginZipDist({ zipName: 'dist' })
  ],
  base: process.env.NODE_ENV === 'development' ? '/' : './',
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, './src/shared'),
      '@': path.resolve(__dirname, './src/renderer'),
    },
  },
  build: {
    outDir:'./dist',
    emptyOutDir: true,
    sourcemap: true,
    minify: false,
  },
  server: {
    port: devPort,
    strictPort: true,
    host: true,
    hmr: {
      port: devPort,
    },
    proxy: {
      '/proxy-mcp': {
        target: 'https://xtest.cnki.net',
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy-mcp/, ''),
        headers: {
          origin: 'https://x.cnki.net',
          referer: 'https://x.cnki.net'
        }
      },
      '/proxy-ix': {
        target: 'https://xfat.cnki.net',
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy-ix/, ''),
      },
      '/proxy-sdk-jwt': {
        target: 'https://xtest.cnki.net/coreapi/api',
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy-sdk-jwt/, ''),
      },
      '/proxy-sdk-ip': {
        target: 'https://xtest.cnki.net/ip',
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy-sdk-ip/, ''),
      },
    },
  },
  optimizeDeps: {
    esbuildOptions: {
      define: {
        __VERSION__: JSON.stringify(katexVersion),
      },
    },
  },
  clearScreen: false,
});
