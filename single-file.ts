/**
 * 工厂的名字，和单文件版的输出位置。构建配置（vite.config.ts）、程序和端到端测试都用它。
 *
 * 名字只在这里和 index.html 的 <title> 里各写一次：标题页、厂区顶栏、导出文件的文件名、单文件版的文件名都从这里取。
 * 改名时两处一起改（tests/content.test.ts 里有一条检查它们一致）。
 * 存档和浏览器存储里用的标识（reboot-factory）是另一回事，不跟着名字改：改了，已有的进度和存档就对不上了。
 */
export const FACTORY_NAME = '华大数智工厂';

/** 学生拿到的就是 dist-single 里的这一个文件 */
export const SINGLE_DIR = 'dist-single';
export const SINGLE_NAME = `${FACTORY_NAME}.html`;

/** 并进页面里的课程配置放在这个元素里，见 src/app/shell/access.ts */
export const EMBEDDED_COURSE_ID = 'site-course';
