// 路径唯一出口：必须在 require('./config') 之前调用 P.init(app)
const path = require('path');
const fs = require('fs');

const P = {
  APP_ROOT: '',
  RESOURCE_ROOT: '',
  USER_DATA: '',
  PORTABLE: false,

  init(app) {
    this.APP_ROOT = app.isPackaged
      ? path.dirname(app.getPath('exe'))
      : path.resolve(__dirname, '..');

    // 测试/多开：显式指定数据目录（单实例锁按 userData 区分）
    if (process.env.PET_USER_DATA) {
      this.USER_DATA = path.resolve(process.env.PET_USER_DATA);
    } else if (fs.existsSync(path.join(this.APP_ROOT, '.portable'))) {
      // 便携模式：exe 旁放 .portable 文件，数据进 exeDir/data
      this.PORTABLE = true;
      this.USER_DATA = path.join(this.APP_ROOT, 'data');
    } else {
      // 钉死固定目录名，不跟随 productName 漂移
      this.USER_DATA = path.join(app.getPath('appData'), 'bookmark-pet');
    }
    // 打包后代码与资源在 resources/app，开发时在项目根目录
    this.RESOURCE_ROOT = app.isPackaged
      ? path.join(process.resourcesPath, 'app')
      : this.APP_ROOT;

    fs.mkdirSync(this.USER_DATA, { recursive: true });
    app.setPath('userData', this.USER_DATA);
    return this;
  },

  file(name) {
    return path.join(this.USER_DATA, name);
  },

  resource(name) {
    return path.join(this.RESOURCE_ROOT || this.APP_ROOT, name);
  }
};

module.exports = P;
