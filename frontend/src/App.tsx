import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Login from './pages/Login';
import Days from './pages/Days';
import Terminal from './pages/Terminal';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/days" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/days" element={<Days />} />
        <Route path="/terminal" element={<Terminal />} />
        <Route path="*" element={<Navigate to="/days" replace />} />
      </Routes>
    </BrowserRouter>
  );
}