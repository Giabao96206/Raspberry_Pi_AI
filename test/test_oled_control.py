import sys
import unittest
from unittest.mock import patch
from pathlib import Path
from PIL import ImageFont
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'python'))
from oled_control import OledControl

class Screen:
    width = 128
    height = 64
    def __init__(self):
        self.commands = []
        self.frames = []
    def set_power(self, value): self.commands.append(('power', value))
    def set_contrast(self, value): self.commands.append(('contrast', value))
    def show(self, value): self.frames.append(value.copy())

def font(size):
    return ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', size)

class ControlTests(unittest.TestCase):
    def test_text_persists_and_vietnamese_long_text_pages(self):
        control, screen = OledControl(), Screen()
        text = 'Xin chào Gia Bảo, mình là Vira. ' * 12
        control.apply({'mode': 'text', 'text': text}, screen, now=100)
        self.assertEqual(control.current(999)['text'], text)
        control.draw_text(screen, font, 100)
        control.draw_text(screen, font, 103)
        self.assertTrue(screen.frames[0].getbbox())
        self.assertNotEqual(screen.frames[0].tobytes(), screen.frames[1].tobytes())
    def test_off_expiry_restores_power_once_and_auto_clears_override(self):
        control, screen = OledControl(), Screen()
        control.apply({'mode': 'off', 'duration_seconds': 7}, screen, now=10)
        control.sync_power(screen, 12)
        self.assertEqual(screen.commands, [('power', False)])
        control.sync_power(screen, 17)
        control.sync_power(screen, 18)
        self.assertEqual(screen.commands, [('power', False), ('power', True)])
        self.assertEqual(control.current(18), {})
        control.apply({'mode': 'expression', 'expression': 'happy'}, screen, now=20)
        self.assertEqual(control.current(30)['expression'], 'happy')
        control.apply({'mode': 'auto'}, screen, now=31)
        self.assertEqual(control.current(31), {})
    def test_chat_music_and_robot_updates_do_not_override_manual_display(self):
        import oled_display
        screen = Screen()
        with patch.object(oled_display, 'local_ip', return_value='test'):
            renderer = oled_display.OledRenderer(screen)
        renderer.update({'control': {'mode': 'expression', 'expression': 'happy'}})
        renderer.update({'display': {'status': 'music', 'emoji': '😠', 'music_progress': 10}})
        renderer.update({'robot': {'mode': 'blocked'}})
        self.assertEqual(renderer._emotion(), 'happy')
        renderer.update({'control': {'mode': 'text', 'text': 'Gia Bảo'}})
        renderer.update({'display': {'status': 'answering', 'text': 'New automatic reply'}})
        renderer.render()
        self.assertEqual(renderer.control.current(0)['text'], 'Gia Bảo')
        count = len(screen.frames)
        renderer.update({'control': {'mode': 'off'}})
        renderer.render()
        self.assertEqual(len(screen.frames), count)
        renderer.update({'control': {'mode': 'auto'}})
        self.assertEqual(renderer._emotion(), 'singing')

    def test_invalid_requests_never_write_to_hardware(self):
        invalid = [dict(mode='text', text=''), dict(mode='text', text='x'*1201),
                   dict(mode='expression', expression='unknown'), dict(mode='off', contrast=256),
                   dict(mode='off', duration_seconds=float('nan')), dict(mode='text', text='ok', font_size=99)]
        for payload in invalid:
            screen, control = Screen(), OledControl()
            with self.assertRaises(ValueError): control.apply(payload, screen)
            self.assertEqual(screen.commands, [])
            self.assertIsNone(control.override)

if __name__ == '__main__': unittest.main()
