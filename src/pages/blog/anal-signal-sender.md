---
layout: '@/layouts/Blog.astro'
title: The anal signal sender
---

For [Open Sauce](https://www.opensauce.com/) 2026 my friend Calvin and I wanted to make something fun to show people. We decided to make a thing that lets you send signals, anally, in a nod to the [Hans Niemann chess cheating scandal](https://en.wikipedia.org/wiki/Carlsen%E2%80%93Niemann_controversy):

![A pair of anal signal senders. They were never deployed to prod.](https://media.wfeng.dev/projects/v1/a-s-s/img-3484--9bb32ebe5d694d81.jpeg)
![A pair of anal signal senders, opened.](https://media.wfeng.dev/projects/v1/a-s-s/img-3485--0231e8218615f8a4.jpeg)

Each device is equipped with a small vibrating motor, force sensor, and we programmed it such that when you squeeze one, the other vibrates. The hope is that this device would enable you to communicate with your partner in a hands-free fashion, using something like Morse code.

This was hacked together the week before Open Sauce in what was essentially four nights. It went something like this:

**Week before.** Get the idea together. \
**Day 1.** Design + print shells. Experiment with electronics. \
**Day 2.** Finalize design. Make electronics for first device. [Try to be really ambitious and print everything in a day](https://youtube.com/live/Kb837szZJ6w). \
**Day 3.** Figure out how to print TPU (first time printing TPU). TPU print worked first try. Booyah. Set a print to print bottoms and go to bed. Wake up four hours later and find that it is all spaghetti. Wake up, fix it, start another 3-hour print. In the meantime, finish the electronics for the second device and vibe code a sh\*tty little control app.

## Technical specs

### Electronics

This is the rough diagram for the electronics for one device:

![Circuit diagram for the anal signal sender.](https://media.wfeng.dev/projects/v1/a-s-s/image--cc2a026de732e089.png)

Bill of materials: small vibrating motor, 3000 mAh LiPo, small ESP, force-sensitive resistor, small flyback diode. All stuff you can find on [insert large online retailer of choice].

As always, this was tested with a breadboard first, then very careful soldering onto a tiny perfboard.

![Breadboard test](https://media.wfeng.dev/projects/v1/a-s-s/img-3203--b524fe8b5c3d4b3d.mov)
![Circuit board, top view](https://media.wfeng.dev/projects/v1/a-s-s/img-4637--31188d2d9d2da708.jpg)
![Circuit board, side view](https://media.wfeng.dev/projects/v1/a-s-s/img-4638--7c7f952c115ddd33.jpg)
![Two completed devices!](https://media.wfeng.dev/projects/v1/a-s-s/img-3212--fd6202f5266e880b.jpeg)

And then we got the real deal working:

![](https://womogenes-media.s3.us-west-004.backblazeb2.com/projects/v1/a-s-s/img-3204--4cc10402c49646e6.mov)

### Shell design

The shell was entirely Calvin (thanks Calvin). First draft, purely for sizing purposes:

![Shell concept render](https://media.wfeng.dev/projects/v1/a-s-s/image--14df0c4df7175c33.png)
![Print of shell concept, 0](https://media.wfeng.dev/projects/v1/a-s-s/img-3195--07e907990e0b975b.jpeg)
![Print of shell concept, 1](https://media.wfeng.dev/projects/v1/a-s-s/img-3196--03d7e8980c6229db.jpeg)
![Test fit of print](https://media.wfeng.dev/projects/v1/a-s-s/img-3197--fcd2cbe7c46077f3.jpg)

Then I requested we make it about 5% bigger (to which Calvin said something like "no one's going to be able to fit that up their ass") and we made the top screw-on for easier electronics insertion:

![Mark 2](https://media.wfeng.dev/projects/v1/a-s-s/image--36505c667aff34e2.png)
![Mark 2, bottom half](https://media.wfeng.dev/projects/v1/a-s-s/image--caf841865dff2f8f.png)
![Printing the TPU cap](https://media.wfeng.dev/projects/v1/a-s-s/img-3213--80ea5baaeb4cede8.jpeg)
![Calvin said "you NEED to print with supports," but actually you didn't.](https://media.wfeng.dev/projects/v1/a-s-s/image--8a79c2413e3895c4.png)
![Printing the base](https://media.wfeng.dev/projects/v1/a-s-s/img-3251--535bdc460ce4009c.jpeg)
![PLA does not work for the cap](https://media.wfeng.dev/projects/v1/a-s-s/img-3227--d37dc60beb0511a5.jpeg)

If you want the code it's all public at https://github.com/womogenes/anal-signal-sender (warning very vibe coded).
