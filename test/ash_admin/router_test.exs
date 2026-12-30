# SPDX-FileCopyrightText: 2020 ash_admin contributors <https://github.com/ash-project/ash_admin/graphs/contributors>
#
# SPDX-License-Identifier: MIT

defmodule AshAdmin.Test.RouterTest do
  @moduledoc false
  use ExUnit.Case, async: true

  import Plug.Test

  describe "__session__/3" do
    test "puts the tenant cookie under its own key, not \"tenant\"" do
      # AshAuthentication reads "tenant" from the LiveView session as the signed in user's
      # tenant, so the dashboard's tenant must not land there.
      session =
        conn(:get, "/admin")
        |> put_req_cookie("tenant", "globex")
        |> Plug.Conn.fetch_cookies()
        |> AshAdmin.Router.__session__(%{})

      assert session["ash_admin_tenant"] == "globex"
      refute Map.has_key?(session, "tenant")
    end

    test "leaves a \"tenant\" set by a session hook alone" do
      session =
        conn(:get, "/admin")
        |> put_req_cookie("tenant", "globex")
        |> Plug.Conn.fetch_cookies()
        |> AshAdmin.Router.__session__(%{}, [{__MODULE__, :host_session, []}])

      assert session["tenant"] == "acme"
      assert session["ash_admin_tenant"] == "globex"
    end
  end

  @doc false
  def host_session(_conn), do: %{"tenant" => "acme"}
end
