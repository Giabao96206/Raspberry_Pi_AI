import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from python.motion_sequence import MotionSequence, validate_steps
from python import robot_nav

class PlanTests(unittest.TestCase):
    def test_forward_three_right_forward_three_stops_only_at_step_boundaries_and_completion(self):
        plan = MotionSequence(validate_steps([
            {'action': 'forward', 'seconds': 3}, {'action': 'right'},
            {'action': 'forward', 'seconds': 3},
        ]))
        commands = []
        for i in range(100):
            command = plan.tick(i / 10)
            if not commands or command != commands[-1]: commands.append(command)
            if plan.state == 'completed': break
        self.assertEqual(commands, ['F', 'S', 'R', 'S', 'F', 'S'])
        self.assertEqual(plan.state, 'completed')
        self.assertEqual([step['seconds'] for step in plan.steps], [3, 1, 3])
    def test_requested_timing_and_estimated_angle_compose_without_fixed_phrase(self):
        steps = validate_steps([{'action':'forward','seconds':5},{'action':'right'}])
        self.assertEqual(steps[0]['seconds'],5)
        self.assertEqual((steps[1]['degrees'],steps[1]['seconds']),(90,1))
        plan=MotionSequence(steps)
        self.assertEqual(plan.tick(0),'F')
        for i in range(1,50): self.assertEqual(plan.tick(i/10),'F')
        self.assertEqual(plan.tick(5),'S');self.assertEqual(plan.tick(5.1),'R')
        for i in range(52,61): self.assertEqual(plan.tick(i/10),'R')
        self.assertEqual(plan.tick(6.2),'S');self.assertEqual(plan.state,'completed')
    def test_parameters_repeat_and_control_stall(self):
        steps=validate_steps([{'action':'forward','distance_m':.36},{'action':'left','degrees':45},{'action':'wait','seconds':.3}],2)
        self.assertEqual(len(steps),6);self.assertEqual(steps[0]['seconds'],2);self.assertEqual(steps[1]['seconds'],.5)
        p=MotionSequence(steps);p.tick(10);self.assertEqual(p.tick(11),'S');self.assertEqual(p.state,'error')
    def test_invalid_plan_is_rejected_whole(self):
        for steps in [[{'action':'shell','seconds':1}],[{'action':'forward','seconds':float('nan')}],[{'action':'right','seconds':1,'degrees':90}],[{'action':'forward','seconds':11}],[{'action':'forward'}],[{'action':'right','degrees':200}]]:
            with self.assertRaises(ValueError): validate_steps(steps)
        with self.assertRaises(ValueError): validate_steps([{'action':'forward','seconds':10}]*7)
        with self.assertRaises(ValueError): validate_steps([{'action':'wait','seconds':1}],True)

    def test_wall_clock_limit_includes_stops_between_steps(self):
        plan = MotionSequence(validate_steps([{'action': 'wait', 'seconds': 10}], 5))
        for i in range(150):
            plan.tick(i * .4)
        self.assertEqual(plan.tick(60), 'S')
        # This plan has already completed its 50-second request. A separate
        # full-duration plan is canceled when inter-step stops exceed 60 sec.
        self.assertEqual(plan.state, 'completed')
        plan = MotionSequence(validate_steps([{'action': 'wait', 'seconds': 10}] * 6))
        for i in range(151):
            command = plan.tick(i * .4)
        self.assertEqual(command, 'S')
        self.assertEqual(plan.state, 'error')
        self.assertIn('wall-clock', plan.reason)

class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.now=100;self.commands=[];self.obstacle=''
        self.n=robot_nav.RobotNavigation.__new__(robot_nav.RobotNavigation)
        n=self.n;n.lock=threading.RLock();n.mode='idle';n.simulation=False;n.turn_rate_dps=90;n.speed_mps=.18
        n.motor=SimpleNamespace(enabled=True,connect=lambda:True,error='',stop=lambda **kw:self.commands.append('EMERGENCY_STOP'))
        n.tof=SimpleNamespace(available=True);n.distance_mm=500;n.vision=SimpleNamespace(available=False)
        n.motion_plan=None;n.motion_command='S'
        n._set_motion=lambda c:(self.commands.append(c),setattr(n,'motion_command',c))
        n._set_camera_active=lambda active:None;n._save_map=lambda:None;n._integrate_pose=lambda dt:None
        n._obstacle_reason=lambda:(self.obstacle,{'frame_at':self.now})
        n.status=lambda:{'mode':n.mode,'motion_plan':n.motion_plan.snapshot() if n.motion_plan else None}
        clock=patch.object(robot_nav,'time',SimpleNamespace(monotonic=lambda:self.now,time=lambda:self.now,sleep=lambda _:None));clock.start();self.addCleanup(clock.stop)
    def start(self):return self.n.start_motion_sequence([{'action':'forward','seconds':5},{'action':'right'}])
    def test_obstacle_and_sensor_loss_cancel_the_remaining_plan(self):
        self.start();self.n._motion_sequence_step();self.assertEqual(self.commands[-1],'F')
        self.obstacle='front obstacle';self.now+=.1;self.n._motion_sequence_step()
        self.assertEqual((self.n.mode,self.commands[-1]),('blocked','S'));self.assertEqual(self.n.motion_plan.state,'blocked')
        self.obstacle='';self.n._motion_sequence_step();self.assertEqual(self.commands[-1],'S')
        self.n.mode='idle';self.start();self.n._motion_sequence_step();self.n.distance_mm=None;self.now+=.1;self.n._motion_sequence_step();self.assertEqual(self.n.motion_plan.state,'blocked')
    def test_stop_and_busy_protection(self):
        self.start();self.n._motion_sequence_step()
        with self.assertRaises(RuntimeError):self.start()
        self.n.stop();self.assertEqual(self.commands[-1],'S');self.assertEqual(self.n.motion_plan.state,'stopped')
        self.n._motion_sequence_step();self.assertEqual(self.commands[-1],'S')

    def test_owner_disabled_distance_threshold_allows_forward_at_169mm(self):
        n = self.n
        n.obstacle_stop_mm = 180
        n.motion_distance_stop_enabled = False
        n.distance_mm = 169
        n._fresh_vision = lambda: {'frame_at': self.now, 'center_blocked': False}
        n._obstacle_reason = lambda: robot_nav.RobotNavigation._obstacle_reason(n)
        self.start(); n._motion_sequence_step()
        self.assertEqual(self.commands[-1], 'F')
        # Disabling the proximity threshold does not treat invalid ranging as clear.
        n.distance_mm = 8190; self.now += .1; n._motion_sequence_step()
        self.assertEqual((n.motion_plan.state, self.commands[-1]), ('blocked', 'S'))

    def test_no_return_measurements_stop_an_active_plan_and_never_resume_it(self):
        for invalid in (8190, 8191, None):
            self.n.mode = 'idle'; self.n.distance_mm = 500
            self.start(); self.n._motion_sequence_step(); self.assertEqual(self.commands[-1], 'F')
            self.n.distance_mm = invalid; self.now += .1; self.n._motion_sequence_step()
            self.assertEqual(self.n.motion_plan.state, 'blocked')
            self.assertEqual(self.commands[-1], 'S')
            self.n.distance_mm = 500; self.n._motion_sequence_step()
            self.assertEqual(self.commands[-1], 'S', 'A recovered sensor must not silently restart the remaining motion')

    def test_sensor_optional_completes_full_sequence_with_absent_invalid_or_close_range(self):
        n = self.n
        n.motion_require_distance = False
        n.motion_distance_stop_enabled = True  # The sensor opt-out also skips proximity checks.
        n.obstacle_stop_mm = 180
        n._fresh_vision = lambda: {'frame_at': self.now, 'center_blocked': False}
        n._obstacle_reason = lambda: robot_nav.RobotNavigation._obstacle_reason(n)
        for available, distance in [(False, None), (True, None), (True, 8190), (True, 8191), (True, 50)]:
            with self.subTest(available=available, distance=distance):
                n.mode = 'idle'; n.tof.available = available; n.distance_mm = distance
                self.commands.clear()
                n.start_motion_sequence([
                    {'action': 'forward', 'seconds': 3},
                    {'action': 'right', 'degrees': 90},
                    {'action': 'forward', 'seconds': 2},
                ])
                for _ in range(90):
                    n._motion_sequence_step()
                    if n.motion_plan.state != 'running': break
                    self.now += .1
                self.assertEqual(n.motion_plan.state, 'completed')
                self.assertEqual((n.mode, self.commands[-1]), ('idle', 'S'))
                changes = [cmd for i, cmd in enumerate(self.commands) if not i or cmd != self.commands[i-1]]
                self.assertEqual(changes, ['S', 'F', 'S', 'R', 'S', 'F', 'S'])

    def test_sensor_optional_still_stops_on_camera_obstacles_and_missing_frames(self):
        n = self.n; n.motion_require_distance = False
        n.tof.available = False; n.distance_mm = None
        self.start(); n._motion_sequence_step(); self.assertEqual(self.commands[-1], 'F')
        self.obstacle = 'camera AI: person'; self.now += .1; n._motion_sequence_step()
        self.assertEqual((n.motion_plan.state, self.commands[-1]), ('blocked', 'S'))
        self.assertEqual(n.motion_plan.reason, 'camera AI: person')
        n.mode = 'idle'; self.obstacle = ''; n.vision.available = True
        n._obstacle_reason = lambda: ('', {'frame_at': 0})
        self.start(); n._motion_sequence_step(); self.assertEqual(self.commands[-1], 'S')
        self.now += 3.1; n._motion_sequence_step()
        self.assertEqual(n.motion_plan.reason, 'No fresh camera obstacle frame')

    def test_default_still_rejects_unavailable_sensor_before_acceptance(self):
        self.n.tof.available = False
        with self.assertRaisesRegex(RuntimeError, 'working VL53L0X'):
            self.start()
        self.assertEqual(self.commands, [])

    def test_initial_sensor_readiness_wait_is_stationary_and_bounded(self):
        self.start();self.n.distance_mm=None
        self.n._motion_sequence_step()
        self.assertEqual(self.commands[-1], 'S')
        self.assertIsNone(self.n.motion_plan.started_at)
        self.now += 3.1
        self.n._motion_sequence_step()
        self.assertEqual(self.commands[-1], 'S')
        self.assertEqual(self.n.motion_plan.state, 'blocked')
    def test_no_blind_reverse_and_no_simulated_claim_with_real_motor_enabled(self):
        with self.assertRaises(RuntimeError):self.n.start_motion_sequence([{'action':'backward','seconds':1}])
        self.n.simulation=True
        with self.assertRaises(RuntimeError):self.start()
        self.assertEqual(self.commands,[])
    def test_uart_error_cancels_plan_and_sends_emergency_stop(self):
        self.start();n=self.n;n.running=True
        def reading():n.running=False;return 500
        n.tof.read_mm=reading
        def failed(command):raise OSError('UART failure')
        n._set_motion=failed;n._loop()
        self.assertEqual(n.motion_plan.state,'error');self.assertEqual(self.commands[-1],'EMERGENCY_STOP')
if __name__=='__main__':unittest.main()
