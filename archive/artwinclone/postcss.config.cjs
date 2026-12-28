const path = require('path');

module.exports = {
  plugins: [
    require(path.resolve(__dirname, '../frontend/node_modules/tailwindcss'))({
      config: path.resolve(__dirname, 'tailwind.config.cjs')
    }),
    require(path.resolve(__dirname, '../frontend/node_modules/autoprefixer'))
  ]
};
