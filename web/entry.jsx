// 独立 iOS 壳的入口：Mini App 只导出 <App />，挂载由宿主负责，这里替宿主做这件事。
import { createRoot } from 'react-dom/client';
import App from '../app/App.jsx';

const container = document.getElementById('root');
createRoot(container).render(<App />);
