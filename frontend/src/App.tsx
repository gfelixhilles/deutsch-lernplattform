import { NavLink, Route, Routes } from 'react-router-dom'
import { BookOpen, Layers, LayoutDashboard, Upload } from 'lucide-react'
import ProgressDashboard from './components/ProgressDashboard'
import LessonList from './components/LessonList'
import LessonView from './components/LessonView'
import ReviewSessionView from './components/ReviewSessionView'
import UploadLesson from './components/UploadLesson'

const NAV = [
  { to: '/', label: 'Übersicht', icon: LayoutDashboard, end: true },
  { to: '/lessons', label: 'Lektionen', icon: BookOpen, end: false },
  { to: '/review', label: 'Wiederholen', icon: Layers, end: false },
  { to: '/upload', label: 'Hochladen', icon: Upload, end: false },
]

export default function App() {
  return (
    <div className="flex min-h-screen flex-col print:block print:min-h-0">
      <header className="border-b border-de-line bg-white print:hidden">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <NavLink to="/" className="flex items-center gap-2.5 text-[17px] font-semibold tracking-tight">
            {/* Schwarz-Rot-Gold appears once, here */}
            <span aria-hidden className="flag-stripe h-[18px] w-[18px] shrink-0 rounded-[3px]" />
            Deutsch Lernplattform
          </NavLink>
          <nav className="flex h-full gap-1 sm:gap-7">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                aria-label={label}
                className={({ isActive }) =>
                  `flex items-center border-b-2 px-3 pt-0.5 text-[15px] font-medium transition-colors sm:px-0 ${
                    isActive ? 'border-de-black text-de-ink' : 'border-transparent text-de-slate hover:text-de-ink'
                  }`
                }
              >
                <Icon className="h-5 w-5 sm:hidden" />
                <span className="hidden sm:inline">{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      <main className="flex flex-1 flex-col print:block">
        <Routes>
          <Route path="/" element={<ProgressDashboard />} />
          <Route path="/lessons" element={<LessonList />} />
          <Route path="/lessons/:lessonId" element={<LessonView />} />
          <Route path="/review" element={<ReviewSessionView />} />
          <Route path="/upload" element={<UploadLesson />} />
          <Route path="*" element={<p className="p-8">Seite nicht gefunden.</p>} />
        </Routes>
      </main>
    </div>
  )
}
