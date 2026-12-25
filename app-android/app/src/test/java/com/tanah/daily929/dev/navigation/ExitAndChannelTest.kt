package com.tanah.daily929.dev.navigation

import com.tanah.daily929.dev.links.AppLink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Root exit protection: always consumed, never stacked, exact reference copy. */
class ExitConfirmationControllerTest {

    /** A root press raises the confirmation instead of exiting. */
    @Test
    fun `a root press raises the confirmation instead of exiting`() {
        var exitCount = 0
        var prompts = 0
        val controller = ExitConfirmationController(
            showPrompt = { prompts++ },
            exit = { exitCount++ },
        )
        controller.request()
        assertEquals(1, prompts)
        assertEquals("no exit happens without the affirmative choice", 0, exitCount)
    }

    /** Repeated presses while the dialog shows are swallowed. */
    @Test
    fun `repeated presses while the dialog shows are swallowed`() {
        var prompts = 0
        val controller = ExitConfirmationController(
            showPrompt = { prompts++ },
            exit = { },
        )
        controller.request()
        controller.request()
        controller.request()
        assertEquals("repeats never stack a second dialog", 1, prompts)
    }

    /** The affirmative choice exits exactly once. */
    @Test
    fun `the affirmative choice exits exactly once`() {
        var exitCount = 0
        lateinit var completion: (Boolean) -> Unit
        val controller = ExitConfirmationController(
            showPrompt = { done -> completion = done },
            exit = { exitCount++ },
        )
        controller.request()
        completion(true)
        assertEquals(1, exitCount)
        assertTrue(controller.isPromptShowing.not())
    }

    /** Cancelling dismisses and re-arms the prompt. */
    @Test
    fun `cancelling dismisses and re-arms the prompt`() {
        var prompts = 0
        lateinit var completion: (Boolean) -> Unit
        val controller = ExitConfirmationController(
            showPrompt = { done ->
                prompts++
                completion = done
            },
            exit = { },
        )
        controller.request()
        completion(false)
        controller.request()
        assertEquals("the next press raises the prompt again", 2, prompts)
    }

    /** A lifecycle-restored prompt keeps single-Back ownership and affirmative exit behavior. */
    @Test
    fun `a restored prompt swallows repeats and resolves exit`() {
        var exitCount = 0
        var prompts = 0
        val controller = ExitConfirmationController(
            showPrompt = { prompts++ },
            exit = { exitCount++ },
        )

        controller.restorePrompt()
        controller.request()
        assertEquals("restoration never raises a duplicate visual prompt", 0, prompts)
        assertTrue(controller.isPromptShowing)

        controller.resolve(true)
        assertEquals(1, exitCount)
        assertTrue(controller.isPromptShowing.not())
    }

    /** The dialog copy is the exact reference strings. */
    @Test
    fun `the dialog copy is the exact reference strings`() {
        assertEquals("תנ\"ך על הפרק", ExitConfirmationController.TITLE)
        assertEquals("מקווים שהלימוד היה מועיל, להתראות בפרק הבא!", ExitConfirmationController.MESSAGE)
        assertEquals("צא מהישומון", ExitConfirmationController.EXIT_LABEL)
        assertEquals("המשך ללמוד", ExitConfirmationController.STAY_LABEL)
    }
}

/** The deep-link pending-target channel — store/consume, restore on failure, running delivery. */
class PendingAppLinkChannelTest {

    /** Cold-start links store and consume exactly once. */
    @Test
    fun `cold-start links store and consume exactly once`() {
        val channel = PendingAppLinkChannel()
        val target = AppLink.Target(perekId = 5)
        channel.onLinkArrived(target, shellRunning = false)
        assertEquals(target, channel.pendingTarget())
        assertEquals(target, channel.consume())
        assertNull("consumption clears the store — the reader owes the target once", channel.consume())
    }

    /** A newer link replaces an unconsumed target. */
    @Test
    fun `a newer link replaces an unconsumed target`() {
        val channel = PendingAppLinkChannel()
        channel.store(AppLink.Target(perekId = 1))
        channel.store(AppLink.Target(perekId = 2, pasukNumber = 3))
        assertEquals(2, channel.consume()?.perekId)
    }

    /** Failed deliveries restore the target for the next appearance. */
    @Test
    fun `failed deliveries restore the target for the next appearance`() {
        val channel = PendingAppLinkChannel()
        val target = AppLink.Target(perekId = 7)
        channel.store(target)
        channel.consume()
        channel.restore(target)
        assertEquals(target, channel.pendingTarget())
    }

    /** Running links deliver to subscribers instead of storing. */
    @Test
    fun `running links deliver to subscribers instead of storing`() {
        val channel = PendingAppLinkChannel()
        val delivered = mutableListOf<AppLink.Target>()
        channel.addListener { delivered.add(it) }
        channel.onLinkArrived(AppLink.Target(perekId = 11), shellRunning = true)
        assertEquals(1, delivered.size)
        assertEquals(11, delivered.first().perekId)
        assertNull("running delivery never stores behind the reader's back", channel.pendingTarget())
    }
}
