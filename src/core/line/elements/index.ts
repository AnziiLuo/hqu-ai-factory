import { registerElement } from '../registry';
import { band } from './band';
import { bin } from './bin';
import { gate } from './gate';
import { learner } from './learner';
import { sensor } from './sensor';

/** 阶段零和阶段一的元件。引入本文件即完成注册。 */
registerElement(sensor);
registerElement(gate);
registerElement(bin);
registerElement(learner);
registerElement(band);

export { band, bin, gate, learner, sensor };
export { PRED, SCORE } from './learner';
export { SINKS, type Sink } from './bin';
