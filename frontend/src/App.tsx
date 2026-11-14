import { NavLink, Route, Routes } from 'react-router-dom'
import { BookOpen, GraduationCap, LayoutDashboard, Upload } from 'lucide-react'
import ProgressDashboard from './components/ProgressDashboard'
import LessonList from './components/LessonList'
import LessonView from './components/LessonView'
import UploadLesson from './components/UploadLesson'

const NAV = [
  { to: '/', label: 'Übersicht', icon: LayoutDashboard, end: true },
  { to: '/lessons', label: 'Lektionen', icon: BookOpen, end: false },
  { to: '/upload', label: 'Hochladen', icon: Upload, end: false },
]

export default function App() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="bg-de-black text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <NavLink to="/" className="flex items-center gap-2 font-semibold">
            <GraduationCap className="h-6 w-6 text-de-gold" />
            Deutsch Lernplattform
          </NavLink>
          <nav className="flex gap-1">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-de-red text-white' : 'text-stone-300 hover:bg-white/10 hover:text-white'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                <span className="hidden sm:inline">{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>
        {/* Schwarz-Rot-Gold: the header itself is the black band */}
        <div className="h-1.5 bg-de-red" />
        <div className="h-1.5 bg-de-gold" />
      </header>

      <main className="flex flex-1 flex-col">
        <Routes>
          <Route path="/" element={<ProgressDashboard />} />
          <Route path="/lessons" element={<LessonList />} />
          <Route path="/lessons/:lessonId" element={<LessonView />} />
          <Route path="/upload" element={<UploadLesson />} />
          <Route path="*" element={<p className="p-8">Seite nicht gefunden.</p>} />
        </Routes>
      </main>
    </div>
  )
}
