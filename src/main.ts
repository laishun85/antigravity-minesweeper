import './style.css';
import { MinesweeperEngine } from './core/engine';
import { BoardView } from './ui/boardView';

const appContainer = document.querySelector<HTMLDivElement>('#app');
if (!appContainer) {
  throw new Error('未找到 #app 挂载容器');
}

const engine = new MinesweeperEngine('beginner');
new BoardView(appContainer, engine);
