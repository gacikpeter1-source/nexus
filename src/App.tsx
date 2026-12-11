import { Routes, Route } from 'react-router-dom'
import AppLayout from './components/layout/AppLayout'
import ProtectedRoute from './components/ProtectedRoute'

// Pages
import Login from './pages/auth/Login'
import Register from './pages/auth/Register'
import VerifyEmail from './pages/auth/VerifyEmail'
import ForgotPassword from './pages/auth/ForgotPassword'
import Dashboard from './pages/Dashboard'
import Profile from './pages/Profile'
import Notifications from './pages/Notifications'
import JoinRequestPage from './pages/JoinRequestPage'
import ClubsList from './pages/clubs/ClubsList'
import CreateClub from './pages/clubs/CreateClub'
import ClubView from './pages/clubs/ClubView'
import ClubTeamsPage from './pages/clubs/ClubTeamsPage'
import ClubSettings from './pages/clubs/ClubSettings'
import TeamView from './pages/teams/TeamView'
import QuickAskView from './pages/teams/QuickAskView'
import CalendarView from './pages/calendar/CalendarView'
import CreateEvent from './pages/calendar/CreateEvent'
import EventDetail from './pages/calendar/EventDetail'
import EventLineup from './pages/calendar/EventLineup'
import ChatsPage from './pages/chat/ChatsPage'
import ParentDashboard from './pages/ParentDashboard'
import CreateChild from './pages/CreateChild'
import ChildSchedule from './pages/ChildSchedule'
import LeagueSchedule from './pages/LeagueSchedule'
import MediaGallery from './pages/MediaGallery'
import EventGallery from './pages/EventGallery'
import AdminPanel from './pages/AdminPanel'
import TrainingBoard from './pages/training/TrainingBoard'
import JoinTeamByLink from './pages/JoinTeamByLink'
import RegistrationResponse from './pages/RegistrationResponse'
import OrdersPage from './pages/orders/OrdersPage'
import CreateOrder from './pages/orders/CreateOrder'
import OrderDetail from './pages/orders/OrderDetail'
import OrderPayments from './pages/orders/OrderPayments'
import RespondToOrder from './pages/orders/RespondToOrder'
import CreateNomination from './pages/nominations/CreateNomination'
import NominationDetail from './pages/nominations/NominationDetail'
import TournamentDetail from './pages/nominations/TournamentDetail'
import ToolsHub from './pages/tools/ToolsHub'
import TournamentTemplates from './pages/tools/TournamentTemplates'
import CreateTournamentRegistration from './pages/tools/CreateTournamentRegistration'
import TournamentRegistrationDetail from './pages/tools/TournamentRegistrationDetail'
import TournamentTV from './pages/tv/TournamentTV'
import TournamentMobile from './pages/tv/TournamentMobile'
import ScorekeeperAccess from './pages/tv/ScorekeeperAccess'
import TvShortLink from './pages/tv/TvShortLink'
import ContactChoice from './pages/ContactChoice'
import CreateStandaloneTournament from './pages/tournaments/CreateStandaloneTournament'
import StandaloneTournamentDetail from './pages/tournaments/StandaloneTournamentDetail'
import TrainingTimerHub from './pages/tools/TrainingTimerHub'
import LineupHub from './pages/tools/LineupHub'
import CreateTrainingTimer from './pages/tools/CreateTrainingTimer'
import TrainingTimerView from './pages/tools/TrainingTimerView'
import InventoryHub from './pages/tools/InventoryHub'
import CreateInventory from './pages/tools/CreateInventory'
import InventoryDetail from './pages/tools/InventoryDetail'
import RinkScheduleHub from './pages/tools/RinkScheduleHub'
import RinkBoardPublic from './pages/tv/RinkBoardPublic'
import CognitiveTrainingHub from './pages/tools/CognitiveTrainingHub'
import CreateCognitiveSession from './pages/tools/CreateCognitiveSession'
import CognitiveSessionControl from './pages/tools/CognitiveSessionControl'
import CognitiveStatsPage from './pages/tools/CognitiveStatsPage'
import MyCognitiveStats from './pages/tools/MyCognitiveStats'
import CognitiveSessionTV from './pages/tv/CognitiveSessionTV'
import Help from './pages/Help'
import Welcome from './pages/Welcome'

// Constants
import { PERMISSIONS } from './constants/permissions'

function App() {
  return (
    <Routes>
      {/* Public Routes */}
      <Route path="/welcome" element={<Welcome />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/join-team" element={<JoinTeamByLink />} />
      <Route path="/registration-response/:entryId" element={<RegistrationResponse />} />
      <Route path="/tv/:nominationId" element={<TournamentTV />} />
      <Route path="/tournament/:nominationId" element={<TournamentMobile />} />
      <Route path="/tournament/:nominationId/scorekeeper" element={<ScorekeeperAccess />} />
      <Route path="/t/:code" element={<TvShortLink />} />
      <Route path="/kontakt" element={<ContactChoice />} />
      <Route path="/rink-board/:clubId" element={<RinkBoardPublic />} />
      <Route path="/tv/cognitive/:sessionId" element={<CognitiveSessionTV />} />
      
      {/* Email Verification Route */}
      <Route path="/verify-email" element={
        <ProtectedRoute>
          <VerifyEmail />
        </ProtectedRoute>
      } />

        {/* Protected Routes */}
        <Route
          path="/*"
          element={
            <ProtectedRoute>
              <AppLayout>
                <Routes>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/profile" element={<Profile />} />
                  <Route path="/notifications" element={<Notifications />} />
                  <Route path="/help" element={<Help />} />
                  <Route path="/join-request" element={<JoinRequestPage />} />
                  <Route path="/admin" element={<AdminPanel />} />
                  {/* Clubs Routes */}
                  <Route path="/clubs" element={<ClubsList />} />
                  <Route
                    path="/clubs/create"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.CREATE_CLUB}>
                        <CreateClub />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/clubs/:clubId" element={<ClubView />} />
                  <Route path="/clubs/:clubId/teams" element={<ClubTeamsPage />} />
                  <Route path="/clubs/:clubId/settings" element={<ClubSettings />} />
                  
                  {/* Team Routes */}
                  <Route path="/clubs/:clubId/teams/:teamId" element={<TeamView />} />
                  <Route path="/clubs/:clubId/teams/:teamId/quick-ask/:quickAskId" element={<QuickAskView />} />

                  {/* Nomination Routes */}
                  <Route path="/clubs/:clubId/teams/:teamId/nominations/new" element={<CreateNomination />} />
                  <Route path="/clubs/:clubId/nominations/:nominationId" element={<NominationDetail />} />
                  <Route path="/clubs/:clubId/tournaments/:nominationId" element={<TournamentDetail />} />

                  {/* Tools */}
                  <Route path="/tools" element={<ToolsHub />} />
                  <Route path="/tools/tournaments" element={<TournamentTemplates />} />
                  <Route path="/tools/tournaments/registrations/new" element={<CreateTournamentRegistration />} />
                  <Route path="/tools/tournaments/registrations/:registrationId" element={<TournamentRegistrationDetail />} />
                  <Route path="/tools/tournaments/new" element={<CreateStandaloneTournament />} />
                  <Route path="/tournaments/:tournamentId" element={<StandaloneTournamentDetail />} />
                  <Route path="/tools/training-timer" element={<TrainingTimerHub />} />
                  <Route path="/tools/lineup" element={<LineupHub />} />
                  <Route path="/tools/training-timer/new" element={<CreateTrainingTimer />} />
                  <Route path="/tools/training-timer/:timerId" element={<TrainingTimerView />} />
                  <Route path="/tools/inventory" element={<InventoryHub />} />
                  <Route path="/tools/inventory/new" element={<CreateInventory />} />
                  <Route path="/tools/inventory/:inventoryId" element={<InventoryDetail />} />
                  <Route path="/tools/rink-schedule" element={<RinkScheduleHub />} />
                  <Route path="/tools/cognitive-training" element={<CognitiveTrainingHub />} />
                  <Route path="/tools/cognitive-training/new" element={<CreateCognitiveSession />} />
                  <Route path="/tools/cognitive-training/stats" element={<CognitiveStatsPage />} />
                  <Route path="/tools/cognitive-training/my-stats" element={<MyCognitiveStats />} />
                  <Route path="/tools/cognitive-training/:sessionId" element={<CognitiveSessionControl />} />

                  {/* Calendar Routes */}
                  <Route path="/calendar" element={<CalendarView />} />
                  <Route
                    path="/calendar/create"
                    element={
                      <ProtectedRoute requiredPermission={PERMISSIONS.CREATE_PERSONAL_EVENT}>
                        <CreateEvent />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/calendar/events/:eventId" element={<EventDetail />} />
                  <Route path="/calendar/events/:eventId/edit" element={<CreateEvent />} />
                  <Route path="/calendar/events/:eventId/lineup" element={<EventLineup />} />
                  
                  {/* Chat Routes */}
                  <Route path="/chat" element={<ChatsPage />} />
                  <Route path="/chat/team/:clubId/:teamId" element={<ChatsPage />} />
                  <Route path="/chat/:chatId" element={<ChatsPage />} />
                  
                  {/* Parent-Child Routes */}
                  <Route path="/parent/dashboard" element={<ParentDashboard />} />
                  <Route path="/parent/create-child" element={<CreateChild />} />
                  <Route path="/parent/child/:childId" element={<ChildSchedule />} />
                  <Route path="/parent/child/:childId/edit" element={<CreateChild />} />
                  
                  {/* League Schedule Routes */}
                  <Route path="/clubs/:clubId/teams/:teamId/league" element={<LeagueSchedule />} />
                  
                  {/* Media Gallery Routes */}
                  <Route path="/media" element={<MediaGallery />} />
                  <Route path="/clubs/:clubId/media" element={<MediaGallery />} />
                  <Route path="/clubs/:clubId/teams/:teamId/media" element={<MediaGallery />} />
                  <Route path="/events/:eventId/gallery" element={<EventGallery />} />

                  {/* Training Board */}
                  <Route path="/training-board" element={<TrainingBoard />} />

                  {/* Orders */}
                  <Route path="/orders" element={<OrdersPage />} />
                  <Route path="/orders/create" element={<CreateOrder />} />
                  <Route path="/orders/:clubId/:orderId/edit" element={<CreateOrder />} />
                  <Route path="/orders/:clubId/:orderId" element={<OrderDetail />} />
                  <Route path="/orders/:clubId/:orderId/payments" element={<OrderPayments />} />
                  <Route path="/orders/:clubId/:orderId/respond" element={<RespondToOrder />} />

                  {/* More routes will be added here */}
                </Routes>
              </AppLayout>
            </ProtectedRoute>
          }
        />
    </Routes>
  )
}

export default App

