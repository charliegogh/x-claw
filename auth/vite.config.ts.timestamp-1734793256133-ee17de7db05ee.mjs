// vite.config.ts
import { defineConfig } from "file:///F:/%E7%A0%94%E5%AD%A6%E7%94%9F%E6%80%81/openx-app/etrans/node_modules/vite/dist/node/index.js";
import react from "file:///F:/%E7%A0%94%E5%AD%A6%E7%94%9F%E6%80%81/openx-app/etrans/node_modules/@vitejs/plugin-react-swc/index.mjs";
import tailwindcss from "file:///F:/%E7%A0%94%E5%AD%A6%E7%94%9F%E6%80%81/openx-app/etrans/node_modules/tailwindcss/lib/index.js";
import autoprefixer from "file:///F:/%E7%A0%94%E5%AD%A6%E7%94%9F%E6%80%81/openx-app/etrans/node_modules/autoprefixer/lib/autoprefixer.js";
import viteCompression from "file:///F:/%E7%A0%94%E5%AD%A6%E7%94%9F%E6%80%81/openx-app/etrans/node_modules/vite-plugin-compression/dist/index.mjs";
import vitePluginZipDist from "file:///F:/%E7%A0%94%E5%AD%A6%E7%94%9F%E6%80%81/openx-app/etrans/node_modules/vite-plugin-dist-zip/dist/distZip.js";
var vite_config_default = defineConfig({
  base: "./",
  plugins: [
    react(),
    viteCompression({
      threshold: 1024 * 500,
      // 对大于500kb的文件进行压缩
      algorithm: "gzip",
      // 采用的压缩算法，默认是 gzip
      ext: ".gz"
      // 生成的压缩包后缀
    }),
    vitePluginZipDist({ zipName: "dist" })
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
      "@": "/src"
    }
  },
  server: {
    proxy: {
      "/api": {
        target: "https://xrtest.cnki.net/openx/",
        ws: true,
        headers: {
          origin: "https://xrtest.cnki.net"
        },
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, "")
      },
      "/proxy-ix": {
        target: "https://xfat.cnki.net",
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy-ix/, "")
      },
      "/proxy-recsys": {
        target: "https://recsys.cnki.net",
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy-recsys/, "")
      },
      "/proxy-jwt": {
        target: "https://xtest.cnki.net/api/api",
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/proxy-jwt/, "")
      }
    }
  }
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsidml0ZS5jb25maWcudHMiXSwKICAic291cmNlc0NvbnRlbnQiOiBbImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCJGOlxcXFxcdTc4MTRcdTVCNjZcdTc1MUZcdTYwMDFcXFxcb3BlbngtYXBwXFxcXGV0cmFuc1wiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9maWxlbmFtZSA9IFwiRjpcXFxcXHU3ODE0XHU1QjY2XHU3NTFGXHU2MDAxXFxcXG9wZW54LWFwcFxcXFxldHJhbnNcXFxcdml0ZS5jb25maWcudHNcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfaW1wb3J0X21ldGFfdXJsID0gXCJmaWxlOi8vL0Y6LyVFNyVBMCU5NCVFNSVBRCVBNiVFNyU5NCU5RiVFNiU4MCU4MS9vcGVueC1hcHAvZXRyYW5zL3ZpdGUuY29uZmlnLnRzXCI7aW1wb3J0IHsgZGVmaW5lQ29uZmlnIH0gZnJvbSAndml0ZSdcclxuaW1wb3J0IHJlYWN0IGZyb20gJ0B2aXRlanMvcGx1Z2luLXJlYWN0LXN3YydcclxuaW1wb3J0IHRhaWx3aW5kY3NzIGZyb20gJ3RhaWx3aW5kY3NzJ1xyXG5pbXBvcnQgYXV0b3ByZWZpeGVyIGZyb20gJ2F1dG9wcmVmaXhlcidcclxuaW1wb3J0IHZpdGVDb21wcmVzc2lvbiBmcm9tICd2aXRlLXBsdWdpbi1jb21wcmVzc2lvbidcclxuaW1wb3J0IHZpdGVQbHVnaW5aaXBEaXN0IGZyb20gJ3ZpdGUtcGx1Z2luLWRpc3QtemlwJ1xyXG4vLyBodHRwczovL3ZpdGVqcy5kZXYvY29uZmlnL1xyXG4vLyBAdHMtaWdub3JlXHJcbmV4cG9ydCBkZWZhdWx0IGRlZmluZUNvbmZpZyh7XHJcbiAgYmFzZTogJy4vJyxcclxuICBwbHVnaW5zOiBbXHJcbiAgICByZWFjdCgpLFxyXG4gICAgdml0ZUNvbXByZXNzaW9uKHtcclxuICAgICAgdGhyZXNob2xkOiAxMDI0ICogNTAwLCAvLyBcdTVCRjlcdTU5MjdcdTRFOEU1MDBrYlx1NzY4NFx1NjU4N1x1NEVGNlx1OEZEQlx1ODg0Q1x1NTM4Qlx1N0YyOVxyXG4gICAgICBhbGdvcml0aG06ICdnemlwJywgLy8gXHU5MUM3XHU3NTI4XHU3Njg0XHU1MzhCXHU3RjI5XHU3Qjk3XHU2Q0Q1XHVGRjBDXHU5RUQ4XHU4QkE0XHU2NjJGIGd6aXBcclxuICAgICAgZXh0OiAnLmd6JyAvLyBcdTc1MUZcdTYyMTBcdTc2ODRcdTUzOEJcdTdGMjlcdTUzMDVcdTU0MEVcdTdGMDBcclxuICAgIH0pLFxyXG4gICAgdml0ZVBsdWdpblppcERpc3QoeyB6aXBOYW1lOiAnZGlzdCcgfSlcclxuICBdLFxyXG4gIGNzczoge1xyXG4gICAgcG9zdGNzczoge1xyXG4gICAgICBwbHVnaW5zOiBbXHJcbiAgICAgICAgdGFpbHdpbmRjc3MsXHJcbiAgICAgICAgYXV0b3ByZWZpeGVyXHJcbiAgICAgIF1cclxuICAgIH1cclxuICB9LFxyXG4gIHJlc29sdmU6IHtcclxuICAgIGFsaWFzOiB7XHJcbiAgICAgICdAJzogJy9zcmMnXHJcbiAgICB9XHJcbiAgfSxcclxuICBzZXJ2ZXI6IHtcclxuICAgIHByb3h5OiB7XHJcbiAgICAgICcvYXBpJzoge1xyXG4gICAgICAgIHRhcmdldDogJ2h0dHBzOi8veHJ0ZXN0LmNua2kubmV0L29wZW54LycsXHJcbiAgICAgICAgd3M6IHRydWUsXHJcbiAgICAgICAgaGVhZGVyczoge1xyXG4gICAgICAgICAgb3JpZ2luOiAnaHR0cHM6Ly94cnRlc3QuY25raS5uZXQnXHJcbiAgICAgICAgfSxcclxuICAgICAgICBjaGFuZ2VPcmlnaW46IHRydWUsXHJcbiAgICAgICAgcmV3cml0ZTogKHBhdGgpID0+IHBhdGgucmVwbGFjZSgvXlxcL2FwaS8sICcnKVxyXG4gICAgICB9LFxyXG4gICAgICAnL3Byb3h5LWl4Jzoge1xyXG4gICAgICAgIHRhcmdldDogJ2h0dHBzOi8veGZhdC5jbmtpLm5ldCcsXHJcbiAgICAgICAgd3M6IHRydWUsXHJcbiAgICAgICAgY2hhbmdlT3JpZ2luOiB0cnVlLFxyXG4gICAgICAgIHJld3JpdGU6IChwYXRoKSA9PiBwYXRoLnJlcGxhY2UoL15cXC9wcm94eS1peC8sICcnKVxyXG4gICAgICB9LFxyXG4gICAgICAnL3Byb3h5LXJlY3N5cyc6IHtcclxuICAgICAgICB0YXJnZXQ6ICdodHRwczovL3JlY3N5cy5jbmtpLm5ldCcsXHJcbiAgICAgICAgd3M6IHRydWUsXHJcbiAgICAgICAgY2hhbmdlT3JpZ2luOiB0cnVlLFxyXG4gICAgICAgIHJld3JpdGU6IChwYXRoKSA9PiBwYXRoLnJlcGxhY2UoL15cXC9wcm94eS1yZWNzeXMvLCAnJylcclxuICAgICAgfSxcclxuICAgICAgJy9wcm94eS1qd3QnOiB7XHJcbiAgICAgICAgdGFyZ2V0OiAnaHR0cHM6Ly94dGVzdC5jbmtpLm5ldC9hcGkvYXBpJyxcclxuICAgICAgICB3czogdHJ1ZSxcclxuICAgICAgICBjaGFuZ2VPcmlnaW46IHRydWUsXHJcbiAgICAgICAgcmV3cml0ZTogKHBhdGgpID0+IHBhdGgucmVwbGFjZSgvXlxcL3Byb3h5LWp3dC8sICcnKVxyXG4gICAgICB9XHJcbiAgICB9XHJcbiAgfVxyXG59KVxyXG5cclxuIl0sCiAgIm1hcHBpbmdzIjogIjtBQUFrUyxTQUFTLG9CQUFvQjtBQUMvVCxPQUFPLFdBQVc7QUFDbEIsT0FBTyxpQkFBaUI7QUFDeEIsT0FBTyxrQkFBa0I7QUFDekIsT0FBTyxxQkFBcUI7QUFDNUIsT0FBTyx1QkFBdUI7QUFHOUIsSUFBTyxzQkFBUSxhQUFhO0FBQUEsRUFDMUIsTUFBTTtBQUFBLEVBQ04sU0FBUztBQUFBLElBQ1AsTUFBTTtBQUFBLElBQ04sZ0JBQWdCO0FBQUEsTUFDZCxXQUFXLE9BQU87QUFBQTtBQUFBLE1BQ2xCLFdBQVc7QUFBQTtBQUFBLE1BQ1gsS0FBSztBQUFBO0FBQUEsSUFDUCxDQUFDO0FBQUEsSUFDRCxrQkFBa0IsRUFBRSxTQUFTLE9BQU8sQ0FBQztBQUFBLEVBQ3ZDO0FBQUEsRUFDQSxLQUFLO0FBQUEsSUFDSCxTQUFTO0FBQUEsTUFDUCxTQUFTO0FBQUEsUUFDUDtBQUFBLFFBQ0E7QUFBQSxNQUNGO0FBQUEsSUFDRjtBQUFBLEVBQ0Y7QUFBQSxFQUNBLFNBQVM7QUFBQSxJQUNQLE9BQU87QUFBQSxNQUNMLEtBQUs7QUFBQSxJQUNQO0FBQUEsRUFDRjtBQUFBLEVBQ0EsUUFBUTtBQUFBLElBQ04sT0FBTztBQUFBLE1BQ0wsUUFBUTtBQUFBLFFBQ04sUUFBUTtBQUFBLFFBQ1IsSUFBSTtBQUFBLFFBQ0osU0FBUztBQUFBLFVBQ1AsUUFBUTtBQUFBLFFBQ1Y7QUFBQSxRQUNBLGNBQWM7QUFBQSxRQUNkLFNBQVMsQ0FBQyxTQUFTLEtBQUssUUFBUSxVQUFVLEVBQUU7QUFBQSxNQUM5QztBQUFBLE1BQ0EsYUFBYTtBQUFBLFFBQ1gsUUFBUTtBQUFBLFFBQ1IsSUFBSTtBQUFBLFFBQ0osY0FBYztBQUFBLFFBQ2QsU0FBUyxDQUFDLFNBQVMsS0FBSyxRQUFRLGVBQWUsRUFBRTtBQUFBLE1BQ25EO0FBQUEsTUFDQSxpQkFBaUI7QUFBQSxRQUNmLFFBQVE7QUFBQSxRQUNSLElBQUk7QUFBQSxRQUNKLGNBQWM7QUFBQSxRQUNkLFNBQVMsQ0FBQyxTQUFTLEtBQUssUUFBUSxtQkFBbUIsRUFBRTtBQUFBLE1BQ3ZEO0FBQUEsTUFDQSxjQUFjO0FBQUEsUUFDWixRQUFRO0FBQUEsUUFDUixJQUFJO0FBQUEsUUFDSixjQUFjO0FBQUEsUUFDZCxTQUFTLENBQUMsU0FBUyxLQUFLLFFBQVEsZ0JBQWdCLEVBQUU7QUFBQSxNQUNwRDtBQUFBLElBQ0Y7QUFBQSxFQUNGO0FBQ0YsQ0FBQzsiLAogICJuYW1lcyI6IFtdCn0K
