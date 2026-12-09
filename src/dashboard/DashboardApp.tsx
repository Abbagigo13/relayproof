import { Navigate, Route, Routes } from 'react-router-dom'
import './dashboard.css'
import { AuthProvider, useAuth } from './auth'
import DashboardLayout from './DashboardLayout'
import AuthPage from './pages/AuthPage'
import { Skeleton } from './ui'
import Agents from './pages/Agents'
import CreateTask from './pages/CreateTask'
import Overview from './pages/Overview'
import ProofPacks from './pages/ProofPacks'
import TaskDetails from './pages/TaskDetails'
import TaskExplorer from './pages/TaskExplorer'
import VerificationRuns from './pages/VerificationRuns'

function Gate() {
  const { user, loading } = useAuth()
  if (loading) return <div style={{ padding: 32 }}><Skeleton rows={3} /></div>
  if (!user) return <AuthPage />
  return (
    <Routes>
      <Route element={<DashboardLayout />}>
        <Route index element={<Overview />} />
        <Route path="tasks" element={<TaskExplorer />} />
        <Route path="tasks/new" element={<CreateTask />} />
        <Route path="tasks/:taskId" element={<TaskDetails />} />
        <Route path="verifications" element={<VerificationRuns />} />
        <Route path="proofpacks" element={<ProofPacks />} />
        <Route path="agents" element={<Agents />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  )
}

export default function DashboardApp() {
  return <AuthProvider><Gate /></AuthProvider>
}
