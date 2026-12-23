package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.network.ApiSigningCredentialProvider
import com.tanah.daily929.dev.network.GraphQLOperationException
import java.io.IOException

internal class SignedApiProbe(
    private val starterRevisionProbe: StarterRevisionProbe,
    private val credentialProvider: ApiSigningCredentialProvider,
) {
    fun run(): DebugShellProbeResult {
        val channel = if (credentialProvider.resolve() == null) {
            "unsigned pass-through"
        } else {
            "signed"
        }
        return try {
            val revisionState = if (starterRevisionProbe.execute() == null) "absent" else "present"
            success("$channel credential channel; starter revision $revisionState")
        } catch (_: IOException) {
            degraded("$channel credential channel; transport I/O failure")
        } catch (error: GraphQLOperationException) {
            DebugShellProbeResult(
                kind = DebugShellProbeKind.SIGNED_API,
                status = graphQLStatus(error),
                summary = "$channel credential channel; ${graphQLDetail(error)}",
            )
        } catch (_: IllegalArgumentException) {
            failure("$channel credential channel; endpoint configuration rejected")
        }
    }

    private fun graphQLStatus(error: GraphQLOperationException): DebugShellProbeStatus = when (error) {
        is GraphQLOperationException.HttpStatus -> DebugShellProbeStatus.DEGRADED
        is GraphQLOperationException.GraphQLErrors -> DebugShellProbeStatus.FAILURE
        is GraphQLOperationException.MissingData -> DebugShellProbeStatus.FAILURE
        is GraphQLOperationException.MalformedResponse -> DebugShellProbeStatus.FAILURE
    }

    private fun graphQLDetail(error: GraphQLOperationException): String = when (error) {
        is GraphQLOperationException.HttpStatus -> "HTTP status ${error.statusCode}"
        is GraphQLOperationException.GraphQLErrors -> "GraphQL errors returned"
        is GraphQLOperationException.MissingData -> "GraphQL response data missing"
        is GraphQLOperationException.MalformedResponse -> "GraphQL response malformed"
    }

    private fun success(summary: String) = DebugShellProbeResult(
        kind = DebugShellProbeKind.SIGNED_API,
        status = DebugShellProbeStatus.SUCCESS,
        summary = summary,
    )

    private fun degraded(summary: String) = DebugShellProbeResult(
        kind = DebugShellProbeKind.SIGNED_API,
        status = DebugShellProbeStatus.DEGRADED,
        summary = summary,
    )

    private fun failure(summary: String) = DebugShellProbeResult(
        kind = DebugShellProbeKind.SIGNED_API,
        status = DebugShellProbeStatus.FAILURE,
        summary = summary,
    )
}
