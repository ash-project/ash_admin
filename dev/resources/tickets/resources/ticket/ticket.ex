# SPDX-FileCopyrightText: 2020 Zach Daniel
# SPDX-FileCopyrightText: 2020 ash_admin contributors <https://github.com/ash-project/ash_admin/graphs/contributors>
#
# SPDX-License-Identifier: MIT

defmodule Demo.Tickets.Ticket do
  use Ash.Resource,
    domain: Demo.Tickets.Domain,
    data_layer: AshPostgres.DataLayer,
    authorizers: [
      Ash.Policy.Authorizer
    ],
    extensions: [
      AshAdmin.Resource
    ]

  alias Demo.Tickets.Ticket.AdminFieldFormats

  admin do
    show_action :read
    table_columns [:id, :representative, :reporter, :reporter_id, :subject, :status, :description, :reporter_name, :due_at, :service_window]
    format_fields [
      description: {AdminFieldFormats, :format_field, [:description]},
      inserted_at: {AdminFieldFormats, :format_field, [:inserted_at]},
      updated_at: {AdminFieldFormats, :format_field, [:updated_at]}
    ]

    form do
      field :description, type: :markdown

      field :photo do
        max_file_size 12_000_000
        accepted_extensions ["image/*"]
      end
    end
  end

  policies do
    bypass always() do
      authorize_if actor_attribute_equals(:admin, true)
    end

    policy action_type(:read) do
      authorize_if actor_attribute_equals(:representative, true)
      authorize_if relates_to_actor_via(:reporter)
      authorize_if always()
    end

    policy changing_relationship(:reporter) do
      authorize_if relating_to_actor(:reporter)
    end
  end

  actions do
    default_accept :*
    read :reported do
      filter reporter: actor(:id)

      pagination offset?: true, countable: true, required?: false, default_limit: 25
    end

    action :ticket_count, :integer do
      run fn _, context ->
        Ash.count(__MODULE__, Ash.Context.to_opts(context))
      end
    end

    action :fake_ticket, :struct do
      constraints instance_of: __MODULE__
      run fn _, context ->
        {:ok, %__MODULE__{id: Ash.UUID.generate()}}
      end
    end

    action :map_type, :map do
      constraints fields: [foo: [type: :integer], bar: [type: :string]]
      run fn _, context ->
        {:ok, %{foo: 10, bar: "hello"}}
      end
    end

    read :assigned do
      filter representative: actor(:id)
      pagination offset?: true, countable: true, required?: false, default_limit: 25
    end

    read :read do
      primary? true
      pagination [
        offset?: true,
        keyset?: true,
        default_limit: 10,
        countable: :by_default
      ]
    end

    # Datetime arguments, to try the timezone picker on a read.
    read :due_between do
      argument :from, :utc_datetime
      argument :to, :utc_datetime

      filter expr(
               (is_nil(^arg(:from)) or due_at >= ^arg(:from)) and
                 (is_nil(^arg(:to)) or due_at < ^arg(:to))
             )

      pagination offset?: true, countable: true, required?: false, default_limit: 25
    end

    read :keyset do
      pagination [
        keyset?: true,
        default_limit: 10
      ]
    end

    create :open do
      accept [:subject, :metadata, :metadatas, :due_at]
      primary? true
      argument :representative, :map, allow_nil?: false
      argument :organization, :map, allow_nil?: false
      argument :tickets, {:array, :map}
      argument :photo, :file

      change manage_relationship(:organization, on_no_match: :create, on_lookup: :relate, on_match: :ignore)
      change manage_relationship(:representative, type: :append)
      change manage_relationship(:tickets, :source_links, on_lookup: {:relate_and_update, :create, :read, :all})
      change {Dev.Changes.RecordFilePath, file_attribute: :photo, path_attribute: :photo_path}
    end

    update :update do
      primary? true
      argument :organization_id, :uuid
      argument :comments, {:array, :map}
      argument :photo, :file
      require_atomic? false

      change {Dev.Changes.RecordFilePath, file_attribute: :photo, path_attribute: :photo_path}
      change manage_relationship(:organization_id, :organization, type: :append_and_remove)
      change manage_relationship(:comments, :comments, type: :direct_control)
    end

    update :assign do
      accept []
      require_atomic? false
      argument :representative, :map
      argument :reassignment_comment, :map, allow_nil?: false

      change manage_relationship(:representative, type: :append)
      change manage_relationship(:reassignment_comment, :comments, type: :create)
    end

    update :link do
      accept []
      require_atomic? false
      argument :tickets, {:array, :map}, allow_nil?: false
      argument :link_comment, :map

      # Uses the defult create action of the join table, which accepts the `type`
      change manage_relationship(:tickets, :source_links, on_lookup: {:relate_and_update, :create, :read, :all})
      change manage_relationship(:link_comment, :comments, type: :create)
    end

    update :nested_example do
      accept [:subject]
      argument :tickets, {:array, :map}
      require_atomic? false

      change manage_relationship(
        :tickets,
        :source_links,
        type: :direct_control,
        on_match: {:update, :nested_example, :update, [:type]},
        on_no_match: {:create, :open, :create, [:type]}
      )
    end

    destroy :destroy do
      primary? true
    end

    # A datetime argument, to try the timezone picker on a destroy.
    destroy :destroy_if_due_before do
      require_atomic? false
      argument :due_before, :utc_datetime, allow_nil?: false

      validate fn changeset, _context ->
        due_at = changeset.data.due_at
        due_before = Ash.Changeset.get_argument(changeset, :due_before)

        cond do
          # Not given yet (the form is built before anything is typed): allow_nil? reports it.
          is_nil(due_before) ->
            :ok

          due_at && DateTime.compare(due_at, due_before) == :lt ->
            :ok

          true ->
            {:error, field: :due_before, message: "the ticket is not due before this time", value: due_before}
        end
      end
    end
  end

  postgres do
    table "tickets"
    repo Demo.Repo
  end

  attributes do
    uuid_primary_key :id

    attribute :subject, :string do
      allow_nil? false
      public? true
      constraints min_length: 5
    end

    attribute :metadata, Demo.Tickets.Ticket.Types.Metadata do
      public? true
    end

    attribute :metadatas, {:array, Demo.Tickets.Ticket.Types.Metadata} do
      public? true
    end

    attribute :description, :string do
      public? true
    end

    attribute :response, :string do
      public? true
    end

    attribute :status, :atom do
      public? true
      allow_nil? false
      default "new"
      constraints one_of: [:new, :investigating, :closed]
    end

    attribute :photo_path, :string, public?: true, writable?: false

    # An editable datetime, to try the timezone picker on creates and updates.
    attribute :due_at, :utc_datetime do
      public? true
    end

    # A datetime range, to try the timezone picker on. Set by the seeds: the admin has no range
    # input yet.
    attribute :service_window, :range do
      public? true
      writable? false
      constraints inner_type: :utc_datetime_usec
    end

    timestamps()
  end

  aggregates do
    first :reporter_name, [:reporter], :first_name
  end

  relationships do
    belongs_to :reporter, Demo.Tickets.Customer, public?: true

    belongs_to :representative, Demo.Tickets.Representative, public?: true
    belongs_to :organization, Demo.Tickets.Organization do
      public? true
      allow_nil? false
    end

    has_many :comments, Demo.Tickets.Comment do
      public? true
      relationship_context %{data_layer: %{table: "ticket_comments"}}
      destination_attribute :resource_id
    end

    many_to_many :source_links, Demo.Tickets.Ticket do
      public? true
      through Demo.Tickets.TicketLink
      source_attribute_on_join_resource :source_id
      destination_attribute_on_join_resource :destination_id
    end

    many_to_many :destination_links, Demo.Tickets.Ticket do
      public? true
      through Demo.Tickets.TicketLink
      source_attribute_on_join_resource :destination_id
      destination_attribute_on_join_resource :source_id
    end
  end
end
