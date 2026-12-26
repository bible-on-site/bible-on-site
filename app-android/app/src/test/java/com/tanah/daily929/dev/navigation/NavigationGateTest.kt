package com.tanah.daily929.dev.navigation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Behavioral contract of the navigation gate — absorb repeats, queue dependents, always release. */
class NavigationGateTest {

    /** User navigation runs when nothing is in flight. */
    @Test
    fun `user navigation runs when nothing is in flight`() {
        val gate = NavigationGate()
        var ran = false
        assertTrue(gate.runUserNavigation { ran = true })
        assertTrue(ran)
        assertTrue(gate.isInFlight())
    }

    /** Repeated user navigation during a transition is absorbed. */
    @Test
    fun `repeated user navigation during a transition is absorbed`() {
        val gate = NavigationGate()
        var first = 0
        var second = 0
        gate.runUserNavigation {
            first++
            // Simulates a double-tap inside the same transition window.
            gate.runUserNavigation { second++ }
        }
        assertEquals(1, first)
        assertEquals("the repeat is absorbed — never a duplicate navigation", 0, second)
    }

    /** Dependent navigation queues behind the in-flight transition. */
    @Test
    fun `dependent navigation queues behind the in-flight transition`() {
        val gate = NavigationGate()
        val order = mutableListOf<String>()
        gate.runUserNavigation {
            order.add("user")
            gate.runQueuedNavigation { order.add("queued") }
        }
        assertEquals("queued work does not run inside the transition", listOf("user"), order)
        gate.completeTransition()
        assertEquals("the queued dependent navigation drains after release", listOf("user", "queued"), order)
    }

    /** The gate always releases after completion. */
    @Test
    fun `the gate always releases after completion`() {
        val gate = NavigationGate()
        gate.runUserNavigation { }
        assertTrue(gate.isInFlight())
        gate.completeTransition()
        assertFalse(gate.isInFlight())
        var ran = false
        assertTrue("user navigation runs again once released", gate.runUserNavigation { ran = true })
        assertTrue(ran)
    }

    /** Drained queued navigation re-arms the gate for later work. */
    @Test
    fun `drained queued navigation re-arms the gate for later work`() {
        val gate = NavigationGate()
        val order = mutableListOf<String>()
        val first = "first"
        val nested = "nested"
        gate.runUserNavigation {
            gate.runQueuedNavigation {
                order.add(first)
                gate.runQueuedNavigation { order.add(nested) }
            }
        }
        gate.completeTransition()
        // The first drained action started its own transition, so the nested
        // dependent work waits for that transition's completion.
        assertEquals(listOf(first), order)
        gate.completeTransition()
        assertEquals(listOf(first, nested), order)
    }
}
