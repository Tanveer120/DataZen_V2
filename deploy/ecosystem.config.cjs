module.exports = {
  apps: [
    {
      name: "datazen-v2",
      script: "dist/src/server.js",
      cwd: "C:\\DataZen\\app",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "2200M",
      node_args: "--max-old-space-size=1536 --max-http-header-size=131072 --env-file=C:\\DataZen\\config\\.env",
      env: {
        NODE_ENV: "production",
        UV_THREADPOOL_SIZE: "32",
      },
      env_production: {
        NODE_ENV: "production",
        UV_THREADPOOL_SIZE: "32",
      },
      out_file: "C:\\DataZen\\logs\\datazen-out.log",
      error_file: "C:\\DataZen\\logs\\datazen-err.log",
      merge_logs: true,
      time: true,
    },
  ],
};
